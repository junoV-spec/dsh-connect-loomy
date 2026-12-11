import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import type { LoomyCredential } from './auth.ts'
import { loomyHeaders } from './catalog.ts'

/** One loopback route set that presents Loomy's credential to pi-ai. */
export interface LoomyShim {
  ready: Promise<void>
  /** `http://127.0.0.1:<port>/v1` — what the provider's models point at. */
  baseUrl(): string
  /** The per-process bearer pi-ai presents to the shim. */
  token(): string
  close(): Promise<void>
}

export interface CredentialSource {
  current(): Promise<LoomyCredential>
}

export interface LoomyShimOptions {
  store: CredentialSource
  client?: string
  logger?: { warn(...args: unknown[]): void }
  /** Fixed port for tests; production always takes an ephemeral one. */
  port?: number
  fetchImpl?: typeof fetch
  /**
   * Called when the gateway rejects the credential that was just used.
   *
   * The shim itself cannot retire a pooled account: it holds no pool. Telling
   * the host lets a pinned member be marked bad once, instead of every following
   * request riding a token the gateway has already refused.
   */
  onRejected?: (credential: LoomyCredential, message: string) => void
}

const BODY_LIMIT = 64 * 1024 * 1024
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

function hostIsLoopback(host: string | undefined): boolean {
  if (host === undefined) return false
  const value = host.trim().toLowerCase()
  if (value.startsWith('[')) {
    const end = value.indexOf(']')
    return end !== -1 && value.slice(0, end + 1) === '[::1]'
  }
  const [name] = value.split(':')
  return name === '127.0.0.1' || name === 'localhost' || name === '::1'
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  if (res.headersSent) {
    res.end()
    return
  }
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'Cache-Control': 'no-store' })
  res.end(payload)
}

function writeError(res: ServerResponse, status: number, message: string, type: string): void {
  writeJson(res, status, { error: { message, type, code: type } })
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * A loopback proxy that owns the Loomy credential.
 *
 * Why a proxy instead of putting the session straight into pi-ai's provider:
 * the session is **short-lived** and Loomy rotates it by rewriting
 * `session.enc`. A provider built with a token snapshot would keep sending a
 * dead one until the adapter was rebuilt; here every child request asks the
 * store for the current credential, so a rotation reaches the next call with no
 * restart. The token also never leaves the host: pi-ai only ever sees a random
 * per-process secret.
 *
 * The proxy forwards bytes; it does not parse or reshape the stream. Loomy's
 * gateway is already OpenAI-compatible (`openai_chat`), so any translation here
 * would be an opportunity to corrupt what already works.
 */
export function createLoomyShim(options: LoomyShimOptions): LoomyShim {
  const secret = randomBytes(32).toString('hex')
  const client = options.client ?? 'loomy-desktop/2.0.0'
  const fetcher = options.fetchImpl ?? fetch
  let server: Server | undefined
  let base: string | undefined
  let active = 0
  const sockets = new Set<import('node:net').Socket>()

  const ready = new Promise<void>((resolve, reject) => {
    const instance = createServer((req, res) => {
      active += 1
      res.on('close', () => { active -= 1 })
      void handle(req, res).catch((error: unknown) => {
        options.logger?.warn('[dsh-connect-loomy] shim request failed', error)
        if (!res.headersSent) writeError(res, 502, error instanceof Error ? error.message : 'Loomy 代理失败', 'SHIM_FAILED')
        else res.end()
      })
    })
    instance.on('connection', socket => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
    })
    instance.on('error', reject)
    instance.listen(options.port ?? 0, '127.0.0.1', () => {
      const address = instance.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('Loomy 代理没有拿到本机端口'))
        return
      }
      base = `http://127.0.0.1:${address.port}/v1`
      resolve()
    })
    server = instance
  })

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Only this machine may talk to the proxy, and only through the loopback
    // name it was given: a page on another origin that guessed the port still
    // has to present the bearer below.
    if (!hostIsLoopback(req.headers.host)) {
      writeError(res, 403, '仅允许本机访问 Loomy 代理', 'FORBIDDEN')
      return
    }
    if (!safeEqual((req.headers.authorization ?? '').replace(/^Bearer /, ''), secret)) {
      writeError(res, 401, 'Loomy 代理凭证无效', 'UNAUTHORIZED')
      return
    }
    const path = (req.url ?? '').split('?')[0] ?? ''
    if (req.method === 'GET' && path === '/v1/models') {
      const credential = await options.store.current()
      const upstream = await fetcher(`${credential.baseUrl}/models`, { method: 'GET', headers: loomyHeaders(credential, client) })
      const text = await upstream.text()
      res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' })
      res.end(text)
      return
    }
    if (req.method !== 'POST' || path !== '/v1/chat/completions') {
      writeError(res, 404, `不支持的 Loomy 代理路由：${req.method ?? ''} ${path}`, 'NOT_FOUND')
      return
    }
    const body = await readBody(req)
    let parsed: { model?: unknown; stream?: unknown }
    try {
      parsed = JSON.parse(body.toString('utf8')) as { model?: unknown; stream?: unknown }
    } catch {
      writeError(res, 400, '请求体不是合法 JSON', 'INVALID_REQUEST')
      return
    }
    if (typeof parsed.model !== 'string' || parsed.model === '') {
      writeError(res, 400, '请求缺少 model', 'INVALID_REQUEST')
      return
    }
    const credential = await options.store.current()
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    let upstream: Response
    try {
      upstream = await fetcher(`${credential.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          ...loomyHeaders(credential, client),
          'Content-Type': 'application/json',
          Accept: parsed.stream === true ? 'text/event-stream' : 'application/json',
          traceparent: `00-${randomBytes(16).toString('hex')}-${randomBytes(8).toString('hex')}-01`,
        },
        body,
        signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted) {
        res.end()
        return
      }
      writeError(res, 502, `连不上 Loomy 模型服务：${error instanceof Error ? error.message : String(error)}`, 'UPSTREAM_TRANSPORT')
      return
    }
    const contentType = upstream.headers.get('content-type') ?? 'application/json'
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => '')
      if (upstream.status === 401) {
        try { options.onRejected?.(credential, '网关拒绝了这次会话令牌（HTTP 401）') } catch { /* the pool is optional */ }
      }
      writeJson(res, upstream.status, {
        error: {
          // The gateway answers `{"code":"100002","desc":"缺少 token"}`; naming
          // the real remedy beats echoing a code whose meaning is "log in again".
          message: upstream.status === 401
            ? 'Loomy 登录已过期。请在 Loomy 里重新登录（发一条消息即可刷新凭证），然后重试。'
            : `Loomy 模型服务返回 HTTP ${upstream.status}：${text.slice(0, 300)}`,
          type: upstream.status === 401 ? 'AUTHENTICATION' : upstream.status === 429 ? 'RATE_LIMIT' : 'UPSTREAM',
          code: upstream.status,
        },
      })
      return
    }
    res.writeHead(upstream.status, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      ...(contentType.includes('text/event-stream') ? { Connection: 'keep-alive', 'X-Accel-Buffering': 'no' } : {}),
    })
    if (upstream.body === null) {
      res.end()
      return
    }
    const stream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream<Uint8Array>)
    stream.on('error', () => res.end())
    stream.pipe(res)
  }

  return {
    ready,
    baseUrl(): string {
      if (base === undefined) throw new Error('Loomy 代理尚未启动')
      return base
    },
    token(): string {
      return secret
    },
    async close(): Promise<void> {
      const instance = server
      if (instance === undefined) return
      server = undefined
      for (const socket of sockets) socket.destroy()
      await new Promise<void>(resolve => instance.close(() => resolve()))
      sockets.clear()
      void active
    },
  }
}
