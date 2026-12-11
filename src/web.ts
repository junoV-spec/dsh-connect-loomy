import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { LoomyModel } from './catalog.ts'
import type { LoomyImageModel } from './image.ts'
import type { LoomyCredentialStatus } from './auth.ts'
import type { LoomyUsageSnapshot } from './usage.ts'
import type { PoolMemberView } from './pool.ts'
import type { CheckInOutcome } from './checkin.ts'

export const STATUS_PATH = '/dsh-connect-loomy/status'
export const REFRESH_PATH = '/dsh-connect-loomy/refresh'
export const POOL_RECORD_PATH = '/dsh-connect-loomy/pool/record'
export const POOL_TEST_PATH = '/dsh-connect-loomy/pool/test'
export const POOL_REMOVE_PATH = '/dsh-connect-loomy/pool/remove'
export const POOL_RENAME_PATH = '/dsh-connect-loomy/pool/rename'
export const POOL_ACTIVATE_PATH = '/dsh-connect-loomy/pool/activate'
export const CHECKIN_PATH = '/dsh-connect-loomy/checkin'
export const PREFS_PATH = '/dsh-connect-loomy/prefs'

/** The account pool as the card sees it: no session, no key material. */
export interface PoolStatus {
  members: PoolMemberView[]
  /** Empty means "follow whatever Loomy is signed into". */
  activeAccountId: string
  /** Why the pool file could not be opened, when it could not. */
  error?: string
}

export interface CheckInStatus {
  /** Whether the plugin tries the daily claim by itself. */
  auto: boolean
  /** `autoCheckIn` is pinned on by the settings document, so the card's switch is read-only. */
  autoLocked: boolean
  /** Today's state from the points summary (`claimed` / `available` / `inactive`). */
  today?: { status: string; amount: number; businessDate: string; resetsAt?: string }
  /** The newest attempt this plugin made, with the account it was made for. */
  lastAttempt?: {
    at: number
    userId: string
    outcome: CheckInOutcome['status']
    amount?: number
    message?: string
  }
}

/** What the settings card draws. Deliberately small and secret-free. */
export interface LoomyStatus {
  credential: LoomyCredentialStatus
  models: LoomyModel[]
  /** Image models and whether the drawing tool is switched on. */
  images: { enabled: boolean, models: LoomyImageModel[] }
  /** Which directory answer this is: the gateway, Loomy's cache, or a built-in list. */
  catalogSource: 'gateway' | 'cache' | 'fallback'
  usage?: LoomyUsageSnapshot
  usageError?: string
  catalogError?: string
  /** Whether the provider route is actually mounted in DSH. */
  provider: { registered: boolean; error?: string }
  /** The local files this plugin reads, so a failure can be explained. */
  paths: { home: string; session: string }
  /** Accounts this plugin has seen, and which one requests are pinned to. */
  pool: PoolStatus
  /** Daily check-in: whether it is automatic, plus what happened last time. */
  checkin: CheckInStatus
  version: string
}

export interface StatusDeps {
  status(): Promise<LoomyStatus>
  refresh(): Promise<LoomyStatus>
  /** Register the account Loomy is signed into right now. */
  recordAccount(): Promise<LoomyStatus>
  testAccount(userId: string): Promise<LoomyStatus>
  removeAccount(userId: string): Promise<LoomyStatus>
  renameAccount(userId: string, label: string): Promise<LoomyStatus>
  /** Pin requests to one pooled member; empty string follows the local session. */
  activateAccount(userId: string): Promise<LoomyStatus>
  /** Try the daily claim once, on the account requests currently resolve to. */
  checkIn(): Promise<LoomyStatus>
  /** Card-owned preferences (currently just the automatic check-in switch). */
  setPrefs(input: { autoCheckIn?: boolean | undefined }): Promise<LoomyStatus>
  version: string
}

const MAX_BODY_BYTES = 16 * 1024

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

/** Same-origin or no Origin at all: the browser's own page is the only caller we accept. */
function originTrusted(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (origin === undefined || origin === '') return true
  try {
    const hostname = new URL(origin).hostname
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
  } catch {
    return false
  }
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (text.trim() === '') {
        resolve({})
        return
      }
      try {
        const value = JSON.parse(text) as unknown
        resolve(value !== null && typeof value === 'object' ? value as Record<string, unknown> : {})
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * The card's feed and its four account-pool actions.
 *
 * The browser half never talks to Loomy's services directly: it has no access
 * to the local credential, and letting a web page call a third-party API with
 * the user's token would be a worse boundary than one extra hop. Every action
 * returns the whole status document so the card never has to guess at partial
 * state, and every write is a POST from the loopback page only.
 */
export function registerLoomyRoutes(ctx: Context, deps: StatusDeps): void {
  ctx.effect(() => {
    const routes: Array<() => void> = []

    const register = (path: string, method: 'GET' | 'POST', run: (body: Record<string, unknown>) => Promise<LoomyStatus>): void => {
      routes.push(ctx.webServer.register({
        kind: 'exact',
        path,
        handler: async (req: IncomingMessage, res: ServerResponse) => {
          if (req.method !== method) {
            json(res, 405, { error: 'method not allowed' })
            return
          }
          if (!originTrusted(req)) {
            json(res, 403, { error: 'origin-not-trusted' })
            return
          }
          try {
            const body = method === 'POST' ? await readBody(req) : {}
            json(res, 200, await run(body))
          } catch (error) {
            json(res, 500, { error: error instanceof Error ? error.message : String(error) })
          }
        },
      }))
    }

    register(STATUS_PATH, 'GET', () => deps.status())
    register(REFRESH_PATH, 'POST', () => deps.refresh())
    register(POOL_RECORD_PATH, 'POST', () => deps.recordAccount())
    register(POOL_TEST_PATH, 'POST', body => deps.testAccount(text(body['userId'])))
    register(POOL_REMOVE_PATH, 'POST', body => deps.removeAccount(text(body['userId'])))
    register(POOL_RENAME_PATH, 'POST', body => deps.renameAccount(text(body['userId']), text(body['label'])))
    register(POOL_ACTIVATE_PATH, 'POST', body => deps.activateAccount(text(body['userId'])))
    register(CHECKIN_PATH, 'POST', () => deps.checkIn())
    register(PREFS_PATH, 'POST', body => deps.setPrefs({ autoCheckIn: typeof body['autoCheckIn'] === 'boolean' ? body['autoCheckIn'] : undefined }))

    return () => {
      for (const dispose of routes) dispose()
    }
  })
  void deps.version
}
