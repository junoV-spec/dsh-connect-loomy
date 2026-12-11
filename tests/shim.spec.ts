import { afterEach, describe, expect, it } from 'vitest'
import { createLoomyShim, type LoomyShim } from '../src/shim.js'
import type { LoomyCredential } from '../src/auth.js'

const credential: LoomyCredential = {
  userId: 'u-1',
  session: 'real-session-token',
  baseUrl: 'https://loomyad.xunfei.cn/api/v1',
  serviceUrl: 'https://loomy.xunfei.cn',
  expiresAt: Date.now() + 3_600_000,
  deviceId: 'desktop-1',
  source: 'local-cache',
}

interface Call { url: string, init: RequestInit | undefined }

function fakeStore(): { current(): Promise<LoomyCredential> } {
  return { current: async () => credential }
}

let shim: LoomyShim | undefined

afterEach(async () => {
  await shim?.close()
  shim = undefined
})

describe('Loomy shim', () => {
  it('rejects a caller without the loopback secret', async () => {
    const instance = createLoomyShim({ store: fakeStore() })
    shim = instance
    await instance.ready
    const response = await fetch(`${instance.baseUrl()}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'x', messages: [] }),
    })
    expect(response.status).toBe(401)
  })

  it('presents both Loomy auth headers and streams the upstream bytes back', async () => {
    const calls: Call[] = []
    const upstream = new Response('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return upstream.clone()
    }) as unknown as typeof fetch
    const instance = createLoomyShim({ store: fakeStore(), fetchImpl })
    shim = instance
    await instance.ready
    const response = await fetch(`${instance.baseUrl()}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instance.token()}` },
      body: JSON.stringify({ model: 'spark-x2.6', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('[DONE]')
    expect(calls).toHaveLength(1)
    const headers = calls[0]!.init!.headers as Record<string, string>
    expect(calls[0]?.url).toBe('https://loomyad.xunfei.cn/api/v1/chat/completions')
    expect(headers.Authorization).toBe('Bearer real-session-token')
    expect(headers.token).toBe('real-session-token')
    expect(headers['X-Loomy-Device-ID']).toBe('desktop-1')
    expect(JSON.parse(String(calls[0]!.init!.body))).toMatchObject({ model: 'spark-x2.6', stream: true })
  })

  it('turns an upstream 401 into a message that names the remedy', async () => {
    const fetchImpl = (async () => new Response('{"code":"100002","desc":"缺少 token"}', { status: 401 })) as unknown as typeof fetch
    const instance = createLoomyShim({ store: fakeStore(), fetchImpl })
    shim = instance
    await instance.ready
    const response = await fetch(`${instance.baseUrl()}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instance.token()}` },
      body: JSON.stringify({ model: 'spark-x2.6', messages: [] }),
    })
    expect(response.status).toBe(401)
    const payload = await response.json() as { error: { message: string } }
    expect(payload.error.message).toContain('重新登录')
  })

  it('serves /v1/models through the same credential', async () => {
    const fetchImpl = (async () => new Response('{"data":[{"id":"spark-x2.6"}]}', { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch
    const instance = createLoomyShim({ store: fakeStore(), fetchImpl })
    shim = instance
    await instance.ready
    const response = await fetch(`${instance.baseUrl()}/models`, { headers: { Authorization: `Bearer ${instance.token()}` } })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('spark-x2.6')
  })
})
