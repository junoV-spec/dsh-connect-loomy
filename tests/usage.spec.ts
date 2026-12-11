import { describe, expect, it } from 'vitest'
import { normalizeBalance, normalizeRecords, normalizeUsage, UsageError } from '../src/usage.js'

describe('normalizeBalance', () => {
  it('sums permanent and daily points and keeps the check-in state', () => {
    const balance = normalizeBalance({
      success: true,
      data: {
        permanent: 3000,
        daily: 4646,
        dailyCheckIn: { status: 'claimed', amount: 5000, businessDate: '2026-12-11', resetsAt: '2026-12-11T16:00:00.000Z' },
      },
    })
    expect(balance).toMatchObject({ permanent: 3000, daily: 4646, total: 7646, dailyCheckIn: { status: 'claimed', amount: 5000 } })
  })

  it('rejects a payload missing a balance instead of showing zero', () => {
    expect(() => normalizeBalance({ data: { permanent: 1 } })).toThrow(UsageError)
    expect(() => normalizeBalance({ data: null })).toThrow(UsageError)
  })
})

describe('normalizeUsage', () => {
  const week = (points: number[]) => ({
    success: true,
    data: {
      timezone: 'Asia/Shanghai',
      today: '2026-12-11',
      days: ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((date, index) => ({
        date,
        points: points[index],
      })),
    },
  })

  it('derives today / yesterday / average from the seven buckets', () => {
    const usage = normalizeUsage(week([0, 0, 0, 0, 0, 100, 300]))
    expect(usage.today).toBe('2026-12-11')
    expect(usage.total).toBe(400)
    expect(usage.current).toBe(300)
    expect(usage.yesterday).toBe(100)
    expect(usage.average).toBeCloseTo(400 / 7, 6)
    expect(usage.changePercent).toBeCloseTo(200, 6)
  })

  it('reports "no comparison" rather than Infinity when yesterday was zero', () => {
    expect(normalizeUsage(week([0, 0, 0, 0, 0, 0, 120])).changePercent).toBeNull()
  })

  it('refuses an incomplete week instead of drawing a partial chart', () => {
    const broken = week([0, 0, 0, 0, 0, 0, 0])
    broken.data.days.pop()
    expect(() => normalizeUsage(broken)).toThrow(UsageError)
    const gapped = week([0, 0, 0, 0, 0, 0, 0])
    gapped.data.days[2] = { date: '2026-12-09', points: 0 }
    expect(() => normalizeUsage(gapped)).toThrow(UsageError)
  })
})

describe('normalizeRecords', () => {
  it('keeps only usable rows', () => {
    const rows = normalizeRecords({
      success: true,
      data: {
        list: [
          { points: 345, createdAt: 1796963414, chatId: 'chat-1' },
          { points: -1, createdAt: 1 },
          { points: 10 },
        ],
      },
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ points: 345, chatId: 'chat-1' })
  })
})
