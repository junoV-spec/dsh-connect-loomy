import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import type { LoomyReasoningLevel } from '../catalog.ts'
import { COPY } from './copy.ts'
import { ensureLoomyStyles } from './ensure-styles.ts'

/** Mirrors `src/web.ts`; pinned by a test so the two never drift. */
export const STATUS_PATH = '/dsh-connect-loomy/status'
export const REFRESH_PATH = '/dsh-connect-loomy/refresh'
export const POOL_RECORD_PATH = '/dsh-connect-loomy/pool/record'
export const POOL_TEST_PATH = '/dsh-connect-loomy/pool/test'
export const POOL_REMOVE_PATH = '/dsh-connect-loomy/pool/remove'
export const POOL_RENAME_PATH = '/dsh-connect-loomy/pool/rename'
export const POOL_ACTIVATE_PATH = '/dsh-connect-loomy/pool/activate'
export const CHECKIN_PATH = '/dsh-connect-loomy/checkin'
export const PREFS_PATH = '/dsh-connect-loomy/prefs'

interface StatusModel {
  id: string
  name: string
  inputTypes: readonly string[]
  contextWindow: number
  maxTokens?: number
  reasoningEfforts?: Partial<Record<LoomyReasoningLevel, string | null>>
  multiplier?: number
}

interface MemberCheck {
  at: number
  ok: boolean
  balance?: number
  error?: string
}

interface PoolMember {
  userId: string
  label?: string
  expiresAt: number
  expired: boolean
  addedAt: number
  lastSeenAt: number
  active: boolean
  lastCheck?: MemberCheck
}

interface CheckInAttempt {
  at: number
  userId: string
  outcome: 'claimed' | 'already' | 'verification-required' | 'rejected'
  amount?: number
  message?: string
}

export interface StatusPayload {
  credential: {
    available: boolean
    source?: string
    userId?: string
    expiresAt?: number
    expired?: boolean
    reason?: string
  }
  models: readonly StatusModel[]
  catalogSource: 'gateway' | 'cache' | 'fallback'
  images?: { enabled: boolean, models: readonly { id: string, name: string, pointsPerImage?: number }[] }
  usage?: {
    balance: { permanent: number; daily: number; total: number; dailyCheckIn?: { status: string; amount: number; businessDate?: string } }
    usage: { days: { date: string; points: number }[]; today: string; total: number; current: number; yesterday: number }
    recent: { points: number; createdAt: number }[]
    fetchedAt: number
  }
  usageError?: string
  catalogError?: string
  provider: { registered: boolean; error?: string }
  paths: { home: string; session: string }
  pool: { members: PoolMember[], activeAccountId: string, error?: string }
  checkin: { auto: boolean, autoLocked?: boolean, today?: { status: string; amount: number; businessDate?: string }, lastAttempt?: CheckInAttempt }
  version: string
}

const SOURCE_TEXT: Record<string, string> = {
  'local-cache': COPY.sourceLocal,
  manual: COPY.sourceManual,
  pool: COPY.sourcePool,
}

/** A small monogram so the header reads as a product, not a heading. */
function Mark(): ReactElement {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" style={{ flex: 'none' }}>
      <defs>
        <linearGradient id="dsm-loomy-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2e7c6e" />
          <stop offset="100%" stopColor="#56a08a" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="22" height="22" rx="6" fill="url(#dsm-loomy-mark)" />
      <circle cx="8" cy="8.5" r="2.4" fill="#fff" fillOpacity="0.92" />
      <circle cx="14" cy="8.5" r="2.4" fill="#fff" fillOpacity="0.92" />
      <path d="M6.6 13.4c1.4 1.9 3 2.8 4.4 2.8s3-0.9 4.4-2.8" stroke="#fff" strokeOpacity="0.92" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    </svg>
  )
}

/** Pin / trash glyphs: three word buttons do not fit the 564px settings column. */
function PinIcon({ on }: { on: boolean }): ReactElement {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      {on
        ? <><path d="M6 2h4l-.6 3.4L11 7H5l1.6-1.6L6 2Z" /><path d="M8 7v6" /></>
        : <><path d="M6 2h4l-.6 3.4L11 7H5l1.6-1.6L6 2Z" strokeDasharray="2 1.4" /><path d="M8 7v6" strokeDasharray="2 1.4" /></>}
    </svg>
  )
}

function TrashIcon(): ReactElement {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.6 8.2h4.8l.6-8.2" />
    </svg>
  )
}

function formatDate(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

function shortDate(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return '—'
  return new Date(value).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}

function dayLabel(iso: string): string {
  const parts = iso.split('-')
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : iso
}

function memberState(member: PoolMember): { text: string, tone: string } {
  if (member.active) return { text: COPY.poolInUse, tone: 'dsm-loomy-chip-brand' }
  if (member.expired) return { text: COPY.poolExpired, tone: 'dsm-loomy-chip-warn' }
  if (member.lastCheck === undefined) return { text: COPY.poolUntested, tone: '' }
  if (member.lastCheck.ok) return { text: COPY.poolReady, tone: 'dsm-loomy-chip-ok' }
  return { text: COPY.poolBroken, tone: 'dsm-loomy-chip-bad' }
}

function dotOf(member: PoolMember): string {
  if (member.active) return 'dsm-loomy-dot dsm-loomy-dot-brand'
  if (member.expired) return 'dsm-loomy-dot dsm-loomy-dot-warn'
  if (member.lastCheck === undefined) return 'dsm-loomy-dot'
  return member.lastCheck.ok ? 'dsm-loomy-dot dsm-loomy-dot-ok' : 'dsm-loomy-dot dsm-loomy-dot-bad'
}

async function readStatus(): Promise<StatusPayload> {
  const response = await fetch(STATUS_PATH, { credentials: 'same-origin' })
  const payload = await response.json() as StatusPayload | { error?: string }
  if (!response.ok) throw new Error((payload as { error?: string }).error ?? `HTTP ${response.status}`)
  return payload as StatusPayload
}

async function postJson(path: string, body?: Record<string, unknown>): Promise<StatusPayload> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const payload = await response.json() as StatusPayload | { error?: string }
  if (!response.ok) throw new Error((payload as { error?: string }).error ?? `HTTP ${response.status}`)
  return payload as StatusPayload
}

/**
 * Everything the card draws, with no fetching of its own.
 *
 * Split from the component that owns the network so the visual layer can be
 * rendered from fixed data: a card that can only be seen by signing into a
 * running host is a card nobody reviews before shipping.
 */
export interface LoomyCardViewProps {
  status?: StatusPayload | undefined
  error?: string | undefined
  busy?: boolean
  /** Which single action is in flight, so one button cannot be clicked twice. */
  pending?: string | undefined
  onRefresh(): void
  onAction(key: string, path: string, body?: Record<string, unknown>): void
}

export function LoomyCardView({ status, error, busy = false, pending, onRefresh, onAction }: LoomyCardViewProps): ReactElement {
  const chart = useMemo(() => {
    const days = status?.usage?.usage.days ?? []
    const max = Math.max(1, ...days.map(day => day.points))
    return { days, max }
  }, [status])

  if (status === undefined) {
    return (
      <div className="dsm-loomy-card">
        <header className="dsm-loomy-head">
          <div className="dsm-loomy-head-copy">
            <h2 className="dsm-loomy-title"><Mark />{COPY.title}</h2>
            <p className="dsm-loomy-subtitle">{error === undefined ? COPY.loading : `${COPY.error}：${error}`}</p>
          </div>
          <div className="dsm-loomy-head-actions">
            <button type="button" className="dsm-loomy-btn dsm-loomy-btn-sm" disabled={busy} onClick={onRefresh}>
              {busy ? COPY.refreshing : COPY.refresh}
            </button>
          </div>
        </header>
        {error === undefined ? null : <div className="dsm-loomy-alert">{error}</div>}
      </div>
    )
  }

  const { credential, usage, pool, checkin } = status
  const attempt = checkin.lastAttempt
  const today = checkin.today
  const images = status.images
  const checkinState = today === undefined
    ? { text: '—', tone: '' }
    : today.status === 'claimed'
      ? { text: `${COPY.checkinClaimed} · ${today.amount.toLocaleString('zh-CN')} 积分`, tone: 'dsm-loomy-chip-ok' }
      : today.status === 'available'
        ? { text: COPY.checkinPending, tone: 'dsm-loomy-chip-warn' }
        : { text: COPY.checkinInactive, tone: '' }

  return (
    <div className="dsm-loomy-card">
      <header className="dsm-loomy-head">
        <div className="dsm-loomy-head-copy">
          <h2 className="dsm-loomy-title">
            <Mark />
            {COPY.title}
            <span className="dsm-loomy-version">v{status.version}</span>
          </h2>
          <p className="dsm-loomy-subtitle">{COPY.subtitle}</p>
        </div>
        <div className="dsm-loomy-head-actions">
          <button type="button" className="dsm-loomy-btn dsm-loomy-btn-sm" disabled={busy} onClick={onRefresh}>
            {busy ? COPY.refreshing : COPY.refresh}
          </button>
        </div>
      </header>

      {error === undefined ? null : <div className="dsm-loomy-alert dsm-loomy-alert-bad">{error}</div>}
      {status.usageError === undefined ? null : <div className="dsm-loomy-alert">积分概览读取失败：{status.usageError}</div>}
      {status.catalogError === undefined ? null : <div className="dsm-loomy-alert">模型目录不是最新：{status.catalogError}</div>}
      {pool.error === undefined ? null : <div className="dsm-loomy-alert">账号池无法读取：{pool.error}</div>}
      {status.provider.registered ? null : (
        <div className="dsm-loomy-alert dsm-loomy-alert-bad">
          provider 未注册，DSH 模型选择器里不会出现 Loomy。
          {status.provider.error === undefined ? null : <div className="dsm-loomy-mono">{status.provider.error}</div>}
        </div>
      )}

      <section className="dsm-loomy-panel">
        <div className="dsm-loomy-panel-head">
          <h3 className="dsm-loomy-panel-title">{COPY.accountPanel}</h3>
          <span className={`dsm-loomy-chip ${credential.available ? 'dsm-loomy-chip-ok' : 'dsm-loomy-chip-warn'}`}>
            <span className={`dsm-loomy-dot ${credential.available ? 'dsm-loomy-dot-ok' : 'dsm-loomy-dot-warn'}`} />
            {credential.available ? COPY.sourceOk : COPY.sourceNone}
          </span>
        </div>
        {credential.available ? (
          <>
            <div className="dsm-loomy-kv"><span className="dsm-loomy-kv-k">当前账号</span><span className="dsm-loomy-kv-v">{credential.userId}</span></div>
            <div className="dsm-loomy-kv"><span className="dsm-loomy-kv-k">凭证来源</span><span className="dsm-loomy-kv-v">{SOURCE_TEXT[credential.source ?? ''] ?? credential.source}</span></div>
            <div className="dsm-loomy-kv"><span className="dsm-loomy-kv-k">会话到期</span><span className="dsm-loomy-kv-v">{formatDate(credential.expiresAt)}</span></div>
          </>
        ) : (
          <div className="dsm-loomy-alert">
            {credential.expired ? COPY.expired : COPY.noCredential}
            {credential.reason === undefined ? null : <div className="dsm-loomy-mono">{credential.reason}</div>}
          </div>
        )}
        <div className="dsm-loomy-kv"><span className="dsm-loomy-kv-k">会话文件</span><span className="dsm-loomy-mono">{status.paths.session}</span></div>
      </section>

      <section className="dsm-loomy-panel">
        <div className="dsm-loomy-panel-head">
          <h3 className="dsm-loomy-panel-title">{COPY.pool} · {pool.members.length}</h3>
          <button
            type="button"
            className="dsm-loomy-btn dsm-loomy-btn-sm"
            disabled={pending !== undefined}
            onClick={() => onAction('record', POOL_RECORD_PATH)}
          >
            {pending === 'record' ? COPY.poolRecording : COPY.poolRecord}
          </button>
        </div>
        <p className="dsm-loomy-panel-note">{COPY.poolHint}</p>
        {pool.members.length === 0 ? (
          <div className="dsm-loomy-empty">{COPY.poolEmpty}</div>
        ) : (
          <div className="dsm-loomy-table">
            <div className="dsm-loomy-row dsm-loomy-row-head">
              <span>成员</span>
              <span>余额</span>
              <span style={{ textAlign: 'right' }}>到期</span>
              <span style={{ justifySelf: 'end' }}>操作</span>
            </div>
            {pool.members.map(member => {
              const state = memberState(member)
              const key = member.userId
              return (
                <div key={member.userId} className={`dsm-loomy-row${member.active ? ' dsm-loomy-row-on' : ''}`}>
                  <div className="dsm-loomy-who">
                    <span className={dotOf(member)} />
                    <div className="dsm-loomy-who-copy">
                      <div className="dsm-loomy-who-top">
                        <span className="dsm-loomy-who-name">{member.label ?? `账号 ····${member.userId.slice(-4)}`}</span>
                        <span className={`dsm-loomy-chip ${state.tone} dsm-loomy-who-chip`}>{state.text}</span>
                      </div>
                      <span className="dsm-loomy-who-id">{member.userId}</span>
                    </div>
                  </div>
                  <span className={`dsm-loomy-cell dsm-loomy-cell-num${member.lastCheck?.ok === true ? '' : ' dsm-loomy-cell-num-off'}`}>
                    {member.lastCheck?.ok === true && member.lastCheck.balance !== undefined
                      ? member.lastCheck.balance.toLocaleString('zh-CN')
                      : '—'}
                  </span>
                  <span className="dsm-loomy-cell dsm-loomy-cell-hide-sm dsm-loomy-cell-end">{shortDate(member.expiresAt)}</span>
                  <div className="dsm-loomy-row-actions">
                    <button
                      type="button"
                      className="dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-quiet"
                      disabled={pending !== undefined}
                      onClick={() => onAction(`test:${key}`, POOL_TEST_PATH, { userId: member.userId })}
                    >
                      {pending === `test:${key}` ? COPY.poolTesting : COPY.poolTest}
                    </button>
                    <button
                      type="button"
                      className={`dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-quiet dsm-loomy-icon-btn${member.active ? ' dsm-loomy-icon-on' : ''}`}
                      title={member.active ? COPY.poolRelease : COPY.poolUse}
                      aria-label={member.active ? COPY.poolRelease : COPY.poolUse}
                      aria-pressed={member.active}
                      disabled={pending !== undefined}
                      onClick={() => onAction(`activate:${key}`, POOL_ACTIVATE_PATH, { userId: member.active ? '' : member.userId })}
                    >
                      <PinIcon on={member.active} />
                    </button>
                    <button
                      type="button"
                      className="dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-quiet dsm-loomy-btn-danger dsm-loomy-icon-btn"
                      title={COPY.poolRemove}
                      aria-label={COPY.poolRemove}
                      disabled={pending !== undefined}
                      onClick={() => onAction(`remove:${key}`, POOL_REMOVE_PATH, { userId: member.userId })}
                    >
                      {pending === `remove:${key}` ? <span className="dsm-loomy-icon-busy">…</span> : <TrashIcon />}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {pool.activeAccountId === '' ? null : (
          <div className="dsm-loomy-kv" style={{ marginTop: 10 }}>
            <span className="dsm-loomy-kv-k">{COPY.poolPinned}</span>
            <span className="dsm-loomy-kv-v">
              {pool.activeAccountId}
              <button
                type="button"
                className="dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-quiet"
                style={{ marginLeft: 8 }}
                disabled={pending !== undefined}
                onClick={() => onAction('release', POOL_ACTIVATE_PATH, { userId: '' })}
              >
                {COPY.poolRelease}
              </button>
            </span>
          </div>
        )}
      </section>

      <section className="dsm-loomy-panel">
        <div className="dsm-loomy-panel-head">
          <h3 className="dsm-loomy-panel-title">{COPY.checkinSection}</h3>
          {today?.status === 'claimed' || today?.status === 'inactive' ? (
            <span className={`dsm-loomy-chip ${checkinState.tone}`}>{checkinState.text}</span>
          ) : (
            <button
              type="button"
              className="dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-primary"
              disabled={pending !== undefined}
              onClick={() => onAction('checkin', CHECKIN_PATH)}
            >
              {pending === 'checkin' ? COPY.checkinRunning : COPY.checkinNow}
            </button>
          )}
        </div>
        <button
          type="button"
          className={`dsm-loomy-toggle dsm-loomy-toggle-btn${checkin.auto ? ' dsm-loomy-toggle-on' : ''}`}
          role="switch"
          aria-checked={checkin.auto}
          disabled={pending !== undefined || checkin.autoLocked === true}
          title={checkin.autoLocked === true ? COPY.checkinLocked : COPY.checkinAuto}
          onClick={() => onAction('prefs', PREFS_PATH, { autoCheckIn: !checkin.auto })}
        >
          <span className="dsm-loomy-toggle-track" />
          <span className="dsm-loomy-toggle-copy">
            <span className="dsm-loomy-toggle-label">{COPY.checkinAuto}</span>
            <span className="dsm-loomy-toggle-hint">
              {checkin.autoLocked === true ? COPY.checkinLocked : checkin.auto ? COPY.checkinAutoOn : COPY.checkinAutoOff}
            </span>
          </span>
        </button>
        <div className="dsm-loomy-kv">
          <span className="dsm-loomy-kv-k">最近尝试</span>
          {attempt === undefined ? (
            <span className="dsm-loomy-kv-v dsm-loomy-dim">还没有自动领取过</span>
          ) : (
            <span className="dsm-loomy-kv-v">
              {formatDate(attempt.at)}
              <div className="dsm-loomy-mono">
                {attempt.outcome === 'claimed'
                  ? `已领取 ${attempt.amount ?? 0} 积分`
                  : attempt.outcome === 'already'
                    ? '今天已经领取过'
                    : attempt.message ?? attempt.outcome}
              </div>
            </span>
          )}
        </div>
        <p className="dsm-loomy-panel-note" style={{ marginTop: 8, marginBottom: 0 }}>{COPY.checkinHint}</p>
      </section>

      {usage === undefined ? null : (
        <section className="dsm-loomy-panel">
          <div className="dsm-loomy-panel-head">
            <h3 className="dsm-loomy-panel-title">{COPY.points}</h3>
            <span className="dsm-loomy-chip">{COPY.usage} · {usage.usage.total.toLocaleString('zh-CN')}</span>
          </div>
          <div className="dsm-loomy-metrics">
            <div className="dsm-loomy-metric">
              <div className="dsm-loomy-metric-label">{COPY.total}</div>
              <div className="dsm-loomy-metric-value">{usage.balance.total.toLocaleString('zh-CN')}</div>
            </div>
            <div className="dsm-loomy-metric">
              <div className="dsm-loomy-metric-label">{COPY.permanent}</div>
              <div className="dsm-loomy-metric-value dsm-loomy-metric-value-sm">{usage.balance.permanent.toLocaleString('zh-CN')}</div>
            </div>
            <div className="dsm-loomy-metric">
              <div className="dsm-loomy-metric-label">{COPY.daily}</div>
              <div className="dsm-loomy-metric-value dsm-loomy-metric-value-sm">{usage.balance.daily.toLocaleString('zh-CN')}</div>
            </div>
            <div className="dsm-loomy-metric">
              <div className="dsm-loomy-metric-label">{COPY.checkinToday}</div>
              <div className="dsm-loomy-metric-value dsm-loomy-metric-value-sm">{usage.usage.current.toLocaleString('zh-CN')}</div>
              <div className="dsm-loomy-metric-sub">{COPY.yesterday} {usage.usage.yesterday}</div>
            </div>
          </div>
          <div className="dsm-loomy-chart">
            {chart.days.map(day => {
              // A zero day draws no bar at all: a 3px stub on every empty day
              // reads as "a little usage", which is the opposite of the data.
              const height = day.points <= 0 ? 0 : Math.max(4, Math.round((day.points / chart.max) * 56))
              const isToday = day.date === usage.usage.today
              return (
                <div className="dsm-loomy-bar" key={day.date} title={`${day.date} · ${day.points} 积分`}>
                  <div className="dsm-loomy-bar-track">
                    <div
                      className={`dsm-loomy-bar-fill${isToday ? ' dsm-loomy-bar-fill-today' : ''}`}
                      style={{ height: `${height}px` }}
                    />
                  </div>
                  <span className="dsm-loomy-bar-label">{dayLabel(day.date)}</span>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {images === undefined || images.models.length === 0 ? null : (
        <section className="dsm-loomy-panel">
          <div className="dsm-loomy-panel-head">
            <h3 className="dsm-loomy-panel-title">生图 · {images.models.length}</h3>
            <span className={`dsm-loomy-chip ${images.enabled ? 'dsm-loomy-chip-ok' : ''}`}>
              {images.enabled ? COPY.imageOn : COPY.imageOff}
            </span>
          </div>
          <div className="dsm-loomy-list">
            {images.models.map(model => (
              <div className="dsm-loomy-list-row" key={model.id}>
                <span className="dsm-loomy-list-name">{model.name}</span>
                <span className="dsm-loomy-list-meta">
                  {model.pointsPerImage === undefined ? COPY.priceUnknown : `约 ${model.pointsPerImage} 积分/张`}
                </span>
              </div>
            ))}
          </div>
          <p className="dsm-loomy-panel-note" style={{ marginTop: 10, marginBottom: 0 }}>
            {images.enabled ? COPY.imageHintOn : COPY.imageHintOff}
          </p>
        </section>
      )}

      <section className="dsm-loomy-panel">
        <div className="dsm-loomy-panel-head">
          <h3 className="dsm-loomy-panel-title">{COPY.models} · {status.models.length}</h3>
          <span className="dsm-loomy-chip">
            {status.catalogSource === 'gateway' ? COPY.catalogGateway : status.catalogSource === 'cache' ? COPY.catalogCache : COPY.catalogFallback}
          </span>
        </div>
        {status.models.length === 0 ? (
          <div className="dsm-loomy-empty">{COPY.noModels}</div>
        ) : (
          <div className="dsm-loomy-list">
            {status.models.map(model => (
              <div className="dsm-loomy-list-row" key={model.id}>
                <span className="dsm-loomy-list-name">
                  {model.name}
                  {model.inputTypes.includes('image') ? <span className="dsm-loomy-list-meta"> · 识图</span> : null}
                </span>
                <span className="dsm-loomy-list-meta">
                  {Math.round(model.contextWindow / 1000)}k
                  {model.multiplier === undefined ? '' : ` · x${Number(model.multiplier.toFixed(2))}`}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

export function LoomyCard(): ReactElement {
  const [status, setStatus] = useState<StatusPayload | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<string | undefined>()

  useEffect(() => { ensureLoomyStyles() }, [])

  const load = useCallback(async (refresh: boolean) => {
    setBusy(true)
    setError(undefined)
    try {
      setStatus(refresh ? await postJson(REFRESH_PATH) : await readStatus())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void load(false)
  }, [load])

  const act = useCallback(async (key: string, path: string, body?: Record<string, unknown>) => {
    setPending(key)
    setError(undefined)
    try {
      setStatus(await postJson(path, body))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPending(undefined)
    }
  }, [])

  return (
    <LoomyCardView
      status={status}
      error={error}
      busy={busy}
      pending={pending}
      onRefresh={() => void load(true)}
      onAction={(key, path, body) => void act(key, path, body)}
    />
  )
}
