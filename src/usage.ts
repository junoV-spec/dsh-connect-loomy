import type { LoomyCredential } from './auth.ts'

/** The point balances the Loomy website reports for one account. */
export interface LoomyBalance {
  /** Bought / granted permanent points. */
  permanent: number
  /** Daily plan points left; resets at `resetsAt`. */
  daily: number
  total: number
  dailyCheckIn?: {
    status: string
    amount: number
    businessDate: string
    resetsAt?: string
  }
}

/** One calendar day of consumption. */
export interface LoomyUsageDay {
  date: string
  points: number
}

/** Seven-day consumption, with the same derived numbers the Loomy app shows. */
export interface LoomyUsageSummary {
  timezone: string
  today: string
  days: LoomyUsageDay[]
  total: number
  current: number
  yesterday: number
  average: number
  changePercent: number | null
}

export interface LoomyUsageRecord {
  points: number
  /** Unix seconds. */
  createdAt: number
  chatId?: string
}

export interface LoomyUsageSnapshot {
  balance: LoomyBalance
  usage: LoomyUsageSummary
  recent: LoomyUsageRecord[]
  /** When this snapshot was read (epoch ms). */
  fetchedAt: number
}

export class UsageError extends Error {
  readonly status: number
  readonly reason: string

  constructor(message: string, status: number, reason = 'USAGE_FAILED') {
    super(message)
    this.name = 'UsageError'
    this.status = status
    this.reason = reason
  }
}

function amount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
}

/** `auth/points-summary`. */
export function normalizeBalance(payload: unknown): LoomyBalance {
  const data = (payload as { data?: unknown })?.data as Record<string, unknown> | undefined
  if (data === null || typeof data !== 'object') throw new UsageError('Loomy 积分响应缺少 data', 502, 'INVALID_BALANCE')
  const permanent = data['permanent']
  const daily = data['daily']
  if (!amount(permanent) || !amount(daily)) throw new UsageError('Loomy 积分响应字段无效', 502, 'INVALID_BALANCE')
  const checkin = data['dailyCheckIn'] as Record<string, unknown> | undefined
  return {
    permanent,
    daily,
    total: permanent + daily,
    ...(checkin !== undefined && checkin !== null && typeof checkin['status'] === 'string'
      ? {
          dailyCheckIn: {
            status: checkin['status'],
            amount: amount(checkin['amount']) ? checkin['amount'] : 0,
            businessDate: validDate(checkin['businessDate']) ? checkin['businessDate'] : '',
            ...(typeof checkin['resetsAt'] === 'string' ? { resetsAt: checkin['resetsAt'] } : {}),
          },
        }
      : {}),
  }
}

/**
 * `points/usage`. Only a complete seven-day document is accepted: a partial
 * answer drawn as a chart would be a fabricated stat, and Loomy returns
 * zero-activity days explicitly, so there is no legitimate reason to see fewer.
 */
export function normalizeUsage(payload: unknown): LoomyUsageSummary {
  const data = (payload as { data?: unknown })?.data as Record<string, unknown> | undefined
  if (data === null || typeof data !== 'object') throw new UsageError('Loomy 用量响应缺少 data', 502, 'INVALID_USAGE')
  const timezone = data['timezone']
  const today = data['today']
  const rawDays = data['days']
  if (typeof timezone !== 'string' || !validDate(today) || !Array.isArray(rawDays) || rawDays.length !== 7) {
    throw new UsageError('Loomy 用量响应不完整', 502, 'INVALID_USAGE')
  }
  const anchor = new Date(`${today}T00:00:00Z`)
  const days: LoomyUsageDay[] = rawDays.map((value, index) => {
    const row = value as Record<string, unknown> | undefined
    const expected = new Date(anchor)
    expected.setUTCDate(expected.getUTCDate() + index - 6)
    const date = expected.toISOString().slice(0, 10)
    if (row === undefined || row['date'] !== date || !amount(row['points'])) {
      throw new UsageError('Loomy 用量响应日期不连续', 502, 'INVALID_USAGE')
    }
    return { date, points: row['points'] }
  })
  const last = days[days.length - 1] as LoomyUsageDay
  const previous = days[days.length - 2] as LoomyUsageDay
  const total = days.reduce((sum, day) => sum + day.points, 0)
  return {
    timezone,
    today,
    days,
    total,
    current: last.points,
    yesterday: previous.points,
    average: total / 7,
    changePercent: previous.points === 0 ? null : ((last.points - previous.points) / previous.points) * 100,
  }
}

/** `points/records?direction=debit&granularity=chat`. */
export function normalizeRecords(payload: unknown): LoomyUsageRecord[] {
  const data = (payload as { data?: unknown })?.data as Record<string, unknown> | undefined
  const list = data?.['list']
  if (!Array.isArray(list)) return []
  return list.flatMap(value => {
    const row = value as Record<string, unknown> | undefined
    if (row === undefined || !amount(row['points']) || typeof row['createdAt'] !== 'number') return []
    return [{
      points: row['points'],
      createdAt: row['createdAt'],
      ...(typeof row['chatId'] === 'string' ? { chatId: row['chatId'] } : {}),
    }]
  })
}

export interface UsageClientOptions {
  fetchImpl?: typeof fetch
  client?: string
  signal?: AbortSignal
  /** Defaults to the app's own business timezone. */
  timezone?: string
}

async function readJson(response: Response, label: string): Promise<unknown> {
  const text = await response.text()
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw new UsageError(`${label}返回了非 JSON 响应（HTTP ${response.status}）`, 502, 'INVALID_RESPONSE')
  }
  if (!response.ok || (payload as { success?: unknown }).success !== true) {
    const message = typeof (payload as { error?: unknown }).error === 'string' ? (payload as { error: string }).error : `HTTP ${response.status}`
    throw new UsageError(`${label}读取失败：${message}`, response.status === 401 ? 401 : 502, 'UPSTREAM_REJECTED')
  }
  return payload
}

/**
 * Read-only points client.
 *
 * Uses the model-session token the Loomy desktop already holds, against the
 * Website's workspace API. Nothing here writes, claims, or spends: the daily
 * check-in is displayed, never triggered — a plugin that clicks "claim" for the
 * user would be spending their chance with no way to show the captcha the
 * Website may require.
 */
export async function readUsage(credential: LoomyCredential, options: UsageClientOptions = {}): Promise<LoomyUsageSnapshot> {
  const fetcher = options.fetchImpl ?? fetch
  const base = `${credential.serviceUrl.replace(/\/+$/, '')}/api/workspace`
  const headers: Record<string, string> = {
    token: credential.session,
    Accept: 'application/json',
    'X-Loomy-Client': options.client ?? 'loomy-desktop/2.0.0',
  }
  const timezone = options.timezone ?? 'Asia/Shanghai'
  const [balanceResponse, usageResponse, recordsResponse] = await Promise.all([
    fetcher(`${base}/auth/points-summary`, { method: 'GET', headers, ...(options.signal === undefined ? {} : { signal: options.signal }) }),
    fetcher(`${base}/points/usage?${new URLSearchParams({ timezone })}`, { method: 'GET', headers, ...(options.signal === undefined ? {} : { signal: options.signal }) }),
    fetcher(`${base}/points/records?${new URLSearchParams({ pageNo: '1', pageSize: '10', direction: 'debit', granularity: 'chat' })}`, { method: 'GET', headers, ...(options.signal === undefined ? {} : { signal: options.signal }) }),
  ])
  const [balancePayload, usagePayload, recordsPayload] = await Promise.all([
    readJson(balanceResponse, 'Loomy 积分'),
    readJson(usageResponse, 'Loomy 用量'),
    readJson(recordsResponse, 'Loomy 消费记录'),
  ])
  return {
    balance: normalizeBalance(balancePayload),
    usage: normalizeUsage(usagePayload),
    recent: normalizeRecords(recordsPayload),
    fetchedAt: Date.now(),
  }
}
