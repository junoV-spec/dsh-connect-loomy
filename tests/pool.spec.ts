import { describe, expect, it } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { LoomyAccountPool } from '../src/pool.js'
import { AtRestStore } from '../src/at-rest.js'
import type { LoomyCredential } from '../src/auth.js'

async function scratchPool(now: () => number = () => 1_800_000_000_000): Promise<LoomyAccountPool> {
  const directory = await mkdtemp(join(tmpdir(), 'loomy-pool-'))
  const atRest = new AtRestStore({
    directory,
    wrapKey: async key => key,
    unwrapKey: async blob => blob,
    platform: 'linux',
  })
  return new LoomyAccountPool({ directory, atRest, now })
}

function credential(userId: string, overrides: Partial<LoomyCredential> = {}): LoomyCredential {
  return {
    userId,
    session: `session-${userId}`,
    baseUrl: 'https://loomyad.xunfei.cn/api/v1',
    serviceUrl: 'https://loomy.xunfei.cn',
    expiresAt: 1_900_000_000_000,
    deviceId: 'desktop-1',
    source: 'local-cache',
    ...overrides,
  }
}

describe('LoomyAccountPool', () => {
  it('records the signed-in account and reads it back as a credential', async () => {
    const pool = await scratchPool()
    await pool.record(credential('u-1'))
    const views = await pool.views('u-1')
    expect(views).toHaveLength(1)
    expect(views[0]).toMatchObject({ userId: 'u-1', active: true, expired: false })
    // The view never carries the session.
    expect(JSON.stringify(views)).not.toContain('session-u-1')
    const resolved = await pool.credential('u-1')
    expect(resolved).toMatchObject({ session: 'session-u-1', source: 'pool', deviceId: 'desktop-1' })
  })

  it('keeps a second account instead of replacing the first', async () => {
    const pool = await scratchPool()
    await pool.record(credential('u-1'))
    await pool.record(credential('u-2'))
    expect((await pool.views(undefined)).map(view => view.userId).sort()).toEqual(['u-1', 'u-2'])
  })

  it('replaces the session when the same account signs in again', async () => {
    const pool = await scratchPool()
    await pool.record(credential('u-1'))
    await pool.record(credential('u-1', { session: 'rotated', expiresAt: 1_950_000_000_000 }))
    expect(await pool.credential('u-1')).toMatchObject({ session: 'rotated', expiresAt: 1_950_000_000_000 })
    expect(await pool.views(undefined)).toHaveLength(1)
  })

  it('marks an expired member without deleting it', async () => {
    const pool = await scratchPool(() => 2_000_000_000_000)
    await pool.record(credential('u-1', { expiresAt: 1_900_000_000_000 }))
    const [view] = await pool.views(undefined)
    expect(view?.expired).toBe(true)
    expect(await pool.credential('u-1')).toBeDefined()
  })

  it('removes a member on request', async () => {
    const pool = await scratchPool()
    await pool.record(credential('u-1'))
    expect(await pool.remove('u-1')).toBe(true)
    expect(await pool.views(undefined)).toEqual([])
    expect(await pool.remove('u-1')).toBe(false)
  })

  it('records a gateway rejection so the card can explain the member', async () => {
    const pool = await scratchPool()
    await pool.record(credential('u-1'))
    await pool.markRejected('u-1', '网关拒绝了这次会话令牌（HTTP 401）')
    const [view] = await pool.views(undefined)
    expect(view?.lastCheck?.ok).toBe(false)
    expect(view?.lastCheck?.error).toContain('401')
  })

  it('tests a member against the points API and stores the balance', async () => {
    const pool = await scratchPool()
    await pool.record(credential('u-1'))
    const fetcher = (async (input: string | URL) => {
      const url = String(input)
      if (url.includes('points-summary')) {
        return new Response(JSON.stringify({ success: true, data: { permanent: 3000, daily: 200 } }), { status: 200 })
      }
      if (url.includes('points/usage')) {
        const days = ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']
          .map(date => ({ date, points: 0 }))
        return new Response(JSON.stringify({
          success: true,
          data: { timezone: 'Asia/Shanghai', today: '2026-12-11', days, total: 0, current: 0, yesterday: 0, average: 0, todayShare: 0 },
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ success: true, data: { list: [], pageNo: 1, pageSize: 10, total: 0 } }), { status: 200 })
    }) as unknown as typeof fetch
    const local = new LoomyAccountPool({
      directory: (pool as unknown as { atRest: { directory: string } }).atRest.directory,
      atRest: (pool as unknown as { atRest: AtRestStore }).atRest,
      fetcher,
    })
    const check = await local.test('u-1')
    expect(check.ok).toBe(true)
    expect(check.balance).toBe(3200)
    const [view] = await local.views(undefined)
    expect(view?.lastCheck?.balance).toBe(3200)
  })

  it('survives a pool file it cannot open by running empty', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'loomy-pool-bad-'))
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(directory, 'accounts.bin'), 'garbage')
    const pool = new LoomyAccountPool({
      directory,
      atRest: new AtRestStore({ directory, wrapKey: async key => key, unwrapKey: async blob => blob, platform: 'linux' }),
    })
    expect(await pool.views(undefined)).toEqual([])
    expect(pool.error).toMatch(/无法读取|无法识别/)
  })
})
