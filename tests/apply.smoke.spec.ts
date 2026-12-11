import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

const state: {
  adapters: Array<{ providers: string[], adapter: unknown }>
  discoveries: string[]
  providers: string[]
  routes: string[]
  discover?: unknown
} = { adapters: [], discoveries: [], providers: [], routes: [] }

function fakeContext() {
  const fake = {
    logger: { info() {}, warn() {}, error() {} },
    fiber: { entry: { options: { id: 'dsh-connect-loomy' } } },
    effect(fn: () => unknown) { return fn() },
    get() { return undefined },
    inject(names: string[], callback: (ctx: unknown) => void) {
      if (names.includes('settings')) {
        callback({ settings: { configure: () => () => {} } })
      }
      if (names.includes('webServer')) {
        callback({
          webServer: (fake as unknown as { webServer: unknown }).webServer,
          effect: (fake as unknown as { effect: unknown }).effect,
        })
      }
      return () => {}
    },
    llm: {
      registerAdapter(providers: string[], adapter: unknown) {
        state.adapters.push({ providers, adapter })
        return Object.assign(() => {}, { replace() {} })
      },
      registerModelDiscovery(ns: string, discover: unknown) {
        state.discoveries.push(ns)
        state['discover'] = discover
        return () => {}
      },
      registerConfigurableProviders(entries: Array<{ provider: string }>) {
        state.providers.push(...entries.map(entry => entry.provider))
        return Object.assign(() => {}, { replace() {} })
      },
    },
    webServer: {
      register(route: { path: string }) {
        state.routes.push(route.path)
        return () => {}
      },
    },
  }
  return fake
}

beforeAll(async () => {
  process.env['LOOMY_HOME'] = await mkdtemp(join(tmpdir(), 'loomy-empty-'))
  // The pool and check-in log live under DSH's home; point it at a scratch
  // directory so a test run never writes into the real profile.
  process.env['DSH_HOME'] = await mkdtemp(join(tmpdir(), 'dsh-home-'))
})

describe('plugin apply', () => {
  it('registers the provider, discovery, directory entry and status routes', async () => {
    const { apply, Config } = await import('../src/index.js')
    const ctx = fakeContext()
    apply(ctx as never, {
      enabled: true,
      enabledModelIds: [],
      manualSession: '',
      manualDeviceId: '',
      drawImageEnabled: false,
      imageModelId: '',
      activeAccountId: '',
      autoCheckIn: false,
    } as never)
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(state.adapters.map(entry => entry.providers)).toContainEqual(['loomy'])
    expect(state.discoveries).toEqual(['dsh-connect-loomy'])
    expect(state.providers).toEqual(['loomy'])
    expect(state.routes).toEqual([
      '/dsh-connect-loomy/status',
      '/dsh-connect-loomy/refresh',
      '/dsh-connect-loomy/pool/record',
      '/dsh-connect-loomy/pool/test',
      '/dsh-connect-loomy/pool/remove',
      '/dsh-connect-loomy/pool/rename',
      '/dsh-connect-loomy/pool/activate',
      '/dsh-connect-loomy/checkin',
      '/dsh-connect-loomy/prefs',
    ])
    expect(typeof Config).toBe('function')
  })
})
