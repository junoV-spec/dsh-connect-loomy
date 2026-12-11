import { describe, expect, it } from 'vitest'
import { createCipheriv, randomBytes } from 'node:crypto'
import { LoomyCredentialStore, CredentialError } from '../src/auth.js'
import { loomyPaths } from '../src/paths.js'

function seal(plaintext: string, key: Buffer): Buffer {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return Buffer.concat([Buffer.from('v10', 'latin1'), nonce, body])
}

const key = randomBytes(32)

function record(overrides: Record<string, unknown> = {}): Buffer {
  return seal(JSON.stringify({
    version: 2,
    account: { userId: 'u-1', serviceUrl: 'https://loomy.xunfei.cn' },
    checkedAt: 1,
    value: {
      userId: 'u-1',
      session: 'session-token',
      baseUrl: 'https://loomyad.xunfei.cn/api/v1/',
      expiresAt: 1_900_000_000_000,
      ...overrides,
    },
  }), key)
}

function storeWith(bytes: Buffer, options: { now?: () => number, deviceId?: string, manual?: string, mtime?: number, size?: number } = {}) {
  const paths = loomyPaths('C:/fake-loomy')
  return {
    paths,
    store: new LoomyCredentialStore({
      paths,
      resolveKey: async () => key,
      readFileImpl: async path => {
        if (path === paths.sessionFile) return bytes
        if (path === paths.deviceIdFile) return Buffer.from(options.deviceId ?? '')
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      },
      statImpl: async () => ({ mtimeMs: options.mtime ?? 1, size: options.size ?? bytes.length }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.manual === undefined ? {} : { manualSession: () => options.manual }),
    }),
  }
}

describe('LoomyCredentialStore', () => {
  it('decrypts the cached credential and normalizes the base URL', async () => {
    const { store } = storeWith(record())
    const credential = await store.current()
    expect(credential).toMatchObject({
      userId: 'u-1',
      session: 'session-token',
      baseUrl: 'https://loomyad.xunfei.cn/api/v1',
      serviceUrl: 'https://loomy.xunfei.cn',
      source: 'local-cache',
    })
  })

  it('carries the install device id when present', async () => {
    const { store } = storeWith(record(), { deviceId: 'desktop-123' })
    expect((await store.current()).deviceId).toBe('desktop-123')
  })

  it('refuses an expired session with an actionable message', async () => {
    const { store } = storeWith(record({ expiresAt: 1_000 }), { now: () => 2_000 })
    await expect(store.current()).rejects.toThrow(/已过期/)
    await expect(store.current()).rejects.toBeInstanceOf(CredentialError)
  })

  it('prefers a manually pasted token over the local file', async () => {
    const { store } = storeWith(record(), { manual: 'pasted-token' })
    const credential = await store.current()
    expect(credential.source).toBe('manual')
    expect(credential.session).toBe('pasted-token')
    expect(credential.serviceUrl).toBe('https://loomy.xunfei.cn')
  })

  it('reports "missing" instead of throwing ENOENT out of status()', async () => {
    const store = new LoomyCredentialStore({
      paths: loomyPaths('C:/fake-loomy'),
      readFileImpl: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) },
      statImpl: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) },
    })
    const status = await store.status()
    expect(status.available).toBe(false)
    expect(status.reason).toMatch(/没有找到/)
  })

  it('re-reads only after the credential file changes', async () => {
    let reads = 0
    const bytes = record()
    const paths = loomyPaths('C:/fake-loomy')
    let mtime = 10
    const store = new LoomyCredentialStore({
      paths,
      resolveKey: async () => key,
      readFileImpl: async (path: string) => { if (path === paths.sessionFile) reads += 1; return bytes },
      statImpl: async () => ({ mtimeMs: mtime, size: 1 }),
      now: () => 1_000,
    })
    await store.current()
    await store.current()
    expect(reads).toBe(1)
    mtime = 11
    await store.current()
    expect(reads).toBe(2)
  })
})
