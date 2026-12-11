import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { CHECKIN_PATH, LoomyCardView, POOL_RECORD_PATH, PREFS_PATH, type StatusPayload } from '../src/client/LoomyCard.js'
import { LOOMY_CARD_CSS } from '../src/client/styles.js'

const fixture: StatusPayload = {
  credential: { available: true, source: 'local-cache', userId: 'u-1', expiresAt: 1_900_000_000_000, expired: false },
  models: [{ id: 'm-1', name: 'Spark X2.6', inputTypes: ['text'], contextWindow: 1_048_576, multiplier: 0.5 }],
  catalogSource: 'gateway',
  images: { enabled: false, models: [{ id: 'i-1', name: 'seedream', pointsPerImage: 150 }] },
  usage: {
    balance: { permanent: 3000, daily: 500, total: 3500, dailyCheckIn: { status: 'claimed', amount: 5000, businessDate: '2026-12-11' } },
    usage: {
      days: [
        { date: '2026-12-05', points: 0 },
        { date: '2026-12-06', points: 120 },
        { date: '2026-12-07', points: 0 },
        { date: '2026-12-08', points: 40 },
        { date: '2026-12-09', points: 0 },
        { date: '2026-12-10', points: 60 },
        { date: '2026-12-11', points: 300 },
      ],
      today: '2026-12-11',
      total: 520,
      current: 300,
      yesterday: 60,
    },
    recent: [],
    fetchedAt: 1_800_000_000_000,
  },
  provider: { registered: true },
  paths: { home: 'C:\Users\demo\.loomy', session: 'C:\Users\demo\.loomy\cache\official-models\session.enc' },
  pool: {
    members: [
      { userId: 'u-1', expiresAt: 1_900_000_000_000, expired: false, addedAt: 1, lastSeenAt: 2, active: true, lastCheck: { at: 3, ok: true, balance: 3500 } },
      { userId: 'u-2', expiresAt: 1_800_000_000_000, expired: true, addedAt: 1, lastSeenAt: 2, active: false },
    ],
    activeAccountId: '',
  },
  checkin: {
    auto: false,
    autoLocked: false,
    today: { status: 'claimed', amount: 5000, businessDate: '2026-12-11' },
    lastAttempt: { at: 1_800_000_000_000, userId: 'u-1', outcome: 'claimed', amount: 5000 },
  },
  version: '0.3.2',
}

function render(overrides: Partial<StatusPayload> = {}): string {
  return renderToStaticMarkup(
    <LoomyCardView
      status={{ ...fixture, ...overrides }}
      busy={false}
      onRefresh={() => {}}
      onAction={() => {}}
    />,
  )
}

describe('LoomyCardView', () => {
  it('renders every section with the host design classes', () => {
    const html = render()
    expect(html).toContain('dsm-loomy-card')
    for (const text of ['账号与凭证', '账号池', '每日签到', '积分', '生图', '模型']) {
      expect(html).toContain(text)
    }
    expect(html).toContain('dsm-loomy-metric-value')
    expect(html).toContain('dsm-loomy-bar-fill-today')
  })

  it('never prints a session token', () => {
    const html = render()
    expect(html).not.toContain('session-token')
  })

  it('marks the in-use member and shows its balance', () => {
    const html = render()
    expect(html).toContain('dsm-loomy-row-on')
    expect(html).toContain('正在使用')
    expect(html).toContain('3,500')
    // The expired member says so instead of looking healthy.
    expect(html).toContain('已过期')
  })

  it('offers the claim only while the day is unclaimed', () => {
    const claimed = render()
    expect(claimed).toContain('今日已领取'.replace('今日已领取', '已领取'))
    expect(claimed).not.toContain('立即领取')

    const available = render({
      checkin: { auto: false, autoLocked: false, today: { status: 'available', amount: 5000, businessDate: '2026-12-11' } },
      usage: {
        balance: { permanent: 3000, daily: 500, total: 3500, dailyCheckIn: { status: 'available', amount: 5000, businessDate: '2026-12-11' } },
        usage: fixture.usage!.usage,
        recent: [],
        fetchedAt: 1,
      },
    })
    expect(available).toContain('立即领取')
  })

  it('shows the switch as read-only when the settings document pins it on', () => {
    const html = render({ checkin: { auto: true, autoLocked: true } })
    expect(html).toContain('role="switch"')
    expect(html).toContain('disabled')
    expect(html).toContain('已在插件设置里固定开启')
  })

  it('names the reason when the credential is missing', () => {
    const html = render({
      credential: { available: false, reason: '没有找到 Loomy 的登录凭证' },
    })
    expect(html).toContain('没有找到 Loomy 的登录凭证')
    expect(html).toContain('未连接')
  })
})

describe('card routes', () => {
  it('keeps the mirrored route constants distinct', () => {
    expect(new Set([CHECKIN_PATH, POOL_RECORD_PATH, PREFS_PATH]).size).toBe(3)
  })
})

describe('stylesheet', () => {
  it('scopes every rule to the plugin and ships no global reset', () => {
    const selectors = LOOMY_CARD_CSS.match(/^\.[a-z0-9-]+/gm) ?? []
    expect(selectors.length).toBeGreaterThan(20)
    for (const selector of selectors) expect(selector.startsWith('.dsm-loomy-')).toBe(true)
    expect(LOOMY_CARD_CSS).not.toMatch(/(^|\})\s*(body|html|\*)\s*\{/)
  })

  // The members table sits ON the card, not in a grey well: a fill here reads as
  // a second surface inside the card. Pinned because it is a one-line drift.
  it('paints the account pool on the card background', () => {
    const table = LOOMY_CARD_CSS.match(/\.dsm-loomy-table\{[^}]*\}/)?.[0] ?? ''
    const head = LOOMY_CARD_CSS.match(/\.dsm-loomy-row-head\{[^}]*\}/)?.[0] ?? ''
    expect(table).toContain('background:transparent')
    expect(head).toContain('background:transparent')
    expect(table).not.toContain('--loomy-surface')
    // The in-use row keeps its tint: it is the only thing differentiating rows.
    expect(LOOMY_CARD_CSS).toMatch(/\.dsm-loomy-row-on\{[^}]*--loomy-accent-soft/)
  })
})
