import { describe, expect, it } from 'vitest'
import { businessDateOf, claimDailyCheckIn, CheckInError } from '../src/checkin.js'
import type { LoomyCredential } from '../src/auth.js'

const credential: LoomyCredential = {
  userId: 'u-1',
  session: 'session-token',
  baseUrl: 'https://loomyad.xunfei.cn/api/v1',
  serviceUrl: 'https://loomy.xunfei.cn',
  expiresAt: 1_900_000_000_000,
  source: 'local-cache',
}

interface Call {
  url: string
  init: RequestInit
}

function fakeFetch(reply: (url: string) => Response): { fetcher: typeof fetch, calls: Call[] } {
  const calls: Call[] = []
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} })
    return reply(String(input))
  }) as unknown as typeof fetch
  return { fetcher, calls }
}

describe('businessDateOf', () => {
  it('uses Shanghai’s calendar date, not UTC', () => {
    // 2026-12-11T15:30Z is already 23:30 in Shanghai; 2026-12-11T16:30Z is the 12th.
    expect(businessDateOf(Date.parse('2026-12-11T15:30:00Z'))).toBe('2026-12-11')
    expect(businessDateOf(Date.parse('2026-12-11T16:30:00Z'))).toBe('2026-12-12')
  })
})

describe('claimDailyCheckIn', () => {
  it('posts the business date with the session token and reports the amount', async () => {
    const { fetcher, calls } = fakeFetch(() => new Response(JSON.stringify({
      success: true,
      data: { dailyCheckIn: { status: 'claimed', amount: 5000, businessDate: '2026-12-11', resetsAt: '2026-12-11T16:00:00.000Z' } },
    }), { status: 200 }))
    const outcome = await claimDailyCheckIn(credential, { fetchImpl: fetcher, businessDate: '2026-12-11' })
    expect(outcome).toEqual({ status: 'claimed', amount: 5000, businessDate: '2026-12-11', resetsAt: '2026-12-11T16:00:00.000Z' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://loomy.xunfei.cn/api/workspace/points/daily-check-in')
    expect((calls[0]?.init.headers as Record<string, string>).token).toBe('session-token')
    expect((calls[0]?.init.headers as Record<string, string>).Origin).toBe('https://loomy.xunfei.cn')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ businessDate: '2026-12-11' })
  })

  it('reports a captcha challenge as a normal outcome, not an error', async () => {
    const { fetcher } = fakeFetch(() => new Response(JSON.stringify({
      success: false,
      code: 'FREE_REWARD_VERIFICATION_REQUIRED',
      desc: '领取奖励需要完成安全验证',
      data: { verificationId: 'v-1', captchaId: 'c-1', expiresAt: '2026-12-11T10:00:00Z' },
    }), { status: 409 }))
    const outcome = await claimDailyCheckIn(credential, { fetchImpl: fetcher, businessDate: '2026-12-11' })
    expect(outcome.status).toBe('verification-required')
    if (outcome.status === 'verification-required') expect(outcome.message).toContain('Loomy 主窗口')
  })

  it('names the remedy when the session is rejected', async () => {
    const { fetcher } = fakeFetch(() => new Response(JSON.stringify({ code: '100002', desc: '缺少 token' }), { status: 401 }))
    const outcome = await claimDailyCheckIn(credential, { fetchImpl: fetcher, businessDate: '2026-12-11' })
    expect(outcome).toEqual({ status: 'rejected', message: '会话已过期或无效，请在 Loomy 里重新登录后刷新' })
  })

  it('reports an out-of-scope account instead of pretending it worked', async () => {
    const { fetcher } = fakeFetch(() => new Response(JSON.stringify({
      success: true,
      data: { dailyCheckIn: { status: 'inactive', amount: 0, businessDate: '2026-12-11', resetsAt: '2026-12-11T16:00:00.000Z' } },
    }), { status: 200 }))
    const outcome = await claimDailyCheckIn(credential, { fetchImpl: fetcher, businessDate: '2026-12-11' })
    expect(outcome.status).toBe('rejected')
  })

  it('treats an already-claimed day as claimed with its amount', async () => {
    const { fetcher } = fakeFetch(() => new Response(JSON.stringify({
      success: true,
      data: { dailyCheckIn: { status: 'claimed', amount: 5000, businessDate: '2026-12-11' } },
    }), { status: 200 }))
    const outcome = await claimDailyCheckIn(credential, { fetchImpl: fetcher, businessDate: '2026-12-11' })
    expect(outcome).toMatchObject({ status: 'claimed', amount: 5000 })
  })

  it('fails loudly when the response is not JSON', async () => {
    const { fetcher } = fakeFetch(() => new Response('<html>gateway</html>', { status: 502 }))
    await expect(claimDailyCheckIn(credential, { fetchImpl: fetcher, businessDate: '2026-12-11' })).rejects.toBeInstanceOf(CheckInError)
  })
})
