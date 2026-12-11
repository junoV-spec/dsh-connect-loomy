import type { LoomyCredential } from './auth.ts'

/**
 * The daily check-in.
 *
 * Loomy grants a fixed number of points once per business day, and the Website
 * endpoint is `POST /api/workspace/points/daily-check-in` with `{businessDate}`.
 * It answers one of three ways:
 *
 *   1. claimed — points landed (this is the normal path),
 *   2. already claimed — the day was collected elsewhere (the desktop, a phone),
 *   3. `FREE_REWARD_VERIFICATION_REQUIRED` — the risk engine wants a captcha.
 *
 * Case 3 is the only one a third party cannot finish: the challenge is rendered
 * by Website's Tencent captcha in Loomy's own window. So this module CLAIMS and
 * never pretends: when verification comes back it reports it and the card tells
 * the user to collect in Loomy itself. That is why the feature is opt-in and why
 * a "needs verification" answer is a normal, documented outcome rather than an
 * error the user should retry forever.
 */

export type CheckInOutcome =
  | { status: 'claimed'; amount: number; businessDate: string; resetsAt?: string }
  | { status: 'already'; amount?: number; businessDate?: string }
  | { status: 'verification-required'; message: string }
  | { status: 'rejected'; message: string }

export interface CheckInOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  /** Override the business date (tests). Defaults to Loomy's own Asia/Shanghai day. */
  businessDate?: string
  client?: string
}

export class CheckInError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'CheckInError'
  }
}

/** The business day Loomy uses for rewards: Shanghai's calendar date. */
export function businessDateOf(now: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(now))
  const pick = (type: string): string => parts.find(part => part.type === type)?.value ?? ''
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

interface CheckInPayload {
  success?: boolean
  code?: string
  desc?: string
  data?: {
    dailyCheckIn?: {
      status?: string
      amount?: number
      businessDate?: string
      resetsAt?: string
    }
    verificationId?: string
    captchaId?: string
  }
}

export async function claimDailyCheckIn(
  credential: LoomyCredential,
  options: CheckInOptions = {},
): Promise<CheckInOutcome> {
  const fetcher = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  const businessDate = options.businessDate ?? businessDateOf(now())
  const base = credential.serviceUrl.replace(/\/+$/, '')
  const url = `${base}/api/workspace/points/daily-check-in`
  let response: Response
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: {
        token: credential.session,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: base,
        'X-Loomy-Client': options.client ?? 'loomy-desktop/2.0.0',
      },
      body: JSON.stringify({ businessDate }),
      redirect: 'error',
    })
  } catch (error) {
    throw new CheckInError('签到请求没有发出（网络或代理问题）', { cause: error })
  }
  let payload: CheckInPayload
  try {
    payload = (await response.json()) as CheckInPayload
  } catch (error) {
    throw new CheckInError(`签到响应不是 JSON（HTTP ${response.status}）`, { cause: error })
  }

  // The verification challenge arrives as a business code, not an HTTP status;
  // checking it first keeps the "you must use Loomy" path from looking like a bug.
  if (payload.code === 'FREE_REWARD_VERIFICATION_REQUIRED') {
    return { status: 'verification-required', message: '签到需要完成安全验证，请在 Loomy 主窗口里领取' }
  }
  if (response.status === 401 || payload.code === '100002') {
    return { status: 'rejected', message: '会话已过期或无效，请在 Loomy 里重新登录后刷新' }
  }
  const state = payload.data?.dailyCheckIn
  if (state !== undefined) {
    const claimed = state.status === 'claimed'
    const amount = typeof state.amount === 'number' && Number.isFinite(state.amount) ? state.amount : undefined
    // The endpoint answers `claimed` for both "you just collected" and "already
    // collected". Loomy's own state carries no "was it me" bit, so the honest
    // report is the amount plus the day, and the card labels it 已领取.
    if (claimed) {
      return {
        status: 'claimed',
        amount: amount ?? 0,
        businessDate: state.businessDate ?? businessDate,
        ...(state.resetsAt === undefined ? {} : { resetsAt: state.resetsAt }),
      }
    }
    if (state.status === 'inactive') {
      return { status: 'rejected', message: '当前账号不在签到活动范围内' }
    }
    if (state.status === 'available') {
      return { status: 'rejected', message: '签到未生效，请稍后在 Loomy 里再试' }
    }
  }
  if (payload.success === false || response.status >= 400) {
    return { status: 'rejected', message: payload.desc ?? `签到失败（HTTP ${response.status}）` }
  }
  throw new CheckInError('签到响应无法识别')
}
