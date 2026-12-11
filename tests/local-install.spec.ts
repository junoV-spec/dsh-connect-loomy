import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LoomyCredentialStore } from '../src/auth.js'
import { fetchCatalog } from '../src/catalog.js'
import { readUsage } from '../src/usage.js'
import { createLoomyShim } from '../src/shim.js'

const sessionFile = join(homedir(), '.loomy', 'cache', 'official-models', 'session.enc')

describe.skipIf(!existsSync(sessionFile))('local Loomy install', () => {
  it('reads the real credential, catalog and points', async () => {
    const store = new LoomyCredentialStore({})
    const status = await store.status()
    console.log('credential', status)
    expect(status.available).toBe(true)
    const credential = await store.current()
    console.log('baseUrl', credential.baseUrl, 'service', credential.serviceUrl, 'device', credential.deviceId)
    const models = await fetchCatalog({ baseUrl: credential.baseUrl, session: credential.session, ...(credential.deviceId ? { deviceId: credential.deviceId } : {}) })
    console.log('models', models.map(m => m.id))
    expect(models.length).toBeGreaterThan(0)
    const usage = await readUsage(credential)
    console.log('balance', usage.balance, 'today', usage.usage.current, 'days', usage.usage.days.length)
    expect(usage.usage.days).toHaveLength(7)
    const shim = createLoomyShim({ store })
    await shim.ready
    try {
      const response = await fetch(`${shim.baseUrl()}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${shim.token()}` },
        body: JSON.stringify({ model: 'Hy4-Flash', messages: [{ role: 'user', content: '只回复 ok' }], max_tokens: 16, stream: false }),
      })
      const text = await response.text()
      console.log('shim status', response.status, text.slice(0, 200))
      expect(response.status).toBe(200)
    } finally {
      await shim.close()
    }
  }, 120_000)
})
