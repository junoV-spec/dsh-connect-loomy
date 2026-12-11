import { join } from 'node:path'
import type { LoomyCredential } from './auth.ts'
import { AtRestStore } from './at-rest.ts'
import { readUsage } from './usage.ts'

/**
 * The account pool.
 *
 * Loomy signs in ONE account per desktop install: `cache/official-models/session.enc`
 * is a single envelope, so there is no "several copies of the app, one per
 * account" arrangement to borrow from. What a pool CAN do here is different and
 * still useful: every time the user signs a different account into Loomy, the
 * session that was already there stays valid until it expires. This module
 * remembers those sessions, so
 *
 *   - a sign-in switch does not strand the previous account's remaining points,
 *   - the provider can be pinned to a specific account instead of "whatever
 *     Loomy is signed into right now", and
 *   - a token that the gateway starts rejecting is retired instead of being
 *     re-presented on every request.
 *
 * It never claims points, never signs in on the user's behalf, and never moves a
 * session off this machine: the pool file is sealed with the OS keystore.
 */

export interface PoolCheck {
  at: number
  ok: boolean
  /** Available points (`permanent + daily`) when the check succeeded. */
  balance?: number
  error?: string
}

export interface PoolMember {
  /** Loomy's `userId`; also the pool key. Never a secret. */
  userId: string
  /** Model-session bearer. Sealed on disk, never logged. */
  session: string
  baseUrl: string
  serviceUrl: string
  expiresAt: number
  deviceId?: string
  /** User-editable label; the card falls back to the id. */
  label?: string
  addedAt: number
  lastSeenAt: number
  lastCheck?: PoolCheck
}

/** What the settings card is allowed to see: no session, ever. */
export interface PoolMemberView {
  userId: string
  label?: string
  expiresAt: number
  expired: boolean
  addedAt: number
  lastSeenAt: number
  active: boolean
  lastCheck?: PoolCheck
}

interface PoolFile {
  version: 1
  members: PoolMember[]
}

const FILE_VERSION = 1
/** Re-sealing the same member more often than this is pure disk churn. */
const TOUCH_INTERVAL_MS = 5 * 60_000

export interface AccountPoolOptions {
  /** Directory for `accounts.bin` and `pool-key.bin`, inside the DSH profile. */
  directory: string
  /** Injected for tests. */
  atRest?: AtRestStore
  now?: () => number
  logger?: { warn(message: string, ...args: unknown[]): void; info?(message: string, ...args: unknown[]): void }
  fetcher?: typeof fetch
}

export class AccountPoolError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'AccountPoolError'
  }
}

export class LoomyAccountPool {
  readonly file: string
  private readonly atRest: AtRestStore
  private readonly now: () => number
  private readonly logger: AccountPoolOptions['logger']
  private readonly fetcher: typeof fetch | undefined
  /** Loaded once, then kept in memory: the file is small and read on every request path. */
  private members: PoolMember[] | undefined
  private loadError: string | undefined
  private tail: Promise<unknown> = Promise.resolve()

  constructor(options: AccountPoolOptions) {
    this.atRest = options.atRest ?? new AtRestStore({ directory: options.directory })
    this.file = join(options.directory, 'accounts.bin')
    this.now = options.now ?? Date.now
    this.logger = options.logger
    this.fetcher = options.fetcher
  }

  /** Serialize mutations: two card actions must not interleave a read and a write. */
  private queue<T>(action: () => Promise<T>): Promise<T> {
    const run = this.tail.then(action, action)
    this.tail = run.catch(() => {})
    return run
  }

  private async ensureLoaded(): Promise<PoolMember[]> {
    if (this.members !== undefined) return this.members
    try {
      const file = await this.atRest.open<PoolFile>(this.file)
      this.members = validMembers(file)
      this.loadError = undefined
    } catch (error) {
      // A corrupted or foreign-keyed pool must not take the plugin down: the
      // provider still works off the local session, the card reports the reason.
      this.members = []
      this.loadError = error instanceof Error ? error.message : String(error)
      this.logger?.warn(`dsh-connect-loomy: 账号池无法读取（${this.loadError}）；本次以空池运行`)
    }
    return this.members
  }

  /** Why the pool is empty, when the file existed but could not be opened. */
  get error(): string | undefined {
    return this.loadError
  }

  async views(activeId: string | undefined): Promise<PoolMemberView[]> {
    const members = await this.ensureLoaded()
    return members
      .map(member => ({
        userId: member.userId,
        ...(member.label === undefined ? {} : { label: member.label }),
        expiresAt: member.expiresAt,
        expired: member.expiresAt <= this.now(),
        addedAt: member.addedAt,
        lastSeenAt: member.lastSeenAt,
        active: member.userId === activeId,
        ...(member.lastCheck === undefined ? {} : { lastCheck: member.lastCheck }),
      }))
      .sort((a, b) => Number(b.active) - Number(a.active) || b.lastSeenAt - a.lastSeenAt)
  }

  /**
   * Register (or refresh) the account Loomy is signed into right now.
   *
   * Called after every successful local read, so switching accounts in Loomy and
   * pressing refresh is the whole ceremony for adding a member. A new session
   * for the same `userId` replaces the old one: Loomy rotated it, the old token
   * is dead.
   */
  async record(credential: LoomyCredential): Promise<PoolMember> {
    return this.queue(async () => {
      const members = await this.ensureLoaded()
      const at = this.now()
      const existing = members.find(member => member.userId === credential.userId)
      if (existing === undefined) {
        const member: PoolMember = {
          userId: credential.userId,
          session: credential.session,
          baseUrl: credential.baseUrl,
          serviceUrl: credential.serviceUrl,
          expiresAt: credential.expiresAt,
          ...(credential.deviceId === undefined ? {} : { deviceId: credential.deviceId }),
          addedAt: at,
          lastSeenAt: at,
        }
        members.push(member)
        await this.save(members)
        this.logger?.info?.(`dsh-connect-loomy: 账号池新增成员 ${credential.userId}`)
        return member
      }
      // A re-read of the same rotating token happens on every request path;
      // only a real change (or a long silence) is worth a write.
      const changed = existing.session !== credential.session
        || existing.expiresAt !== credential.expiresAt
        || existing.baseUrl !== credential.baseUrl
      const stale = at - existing.lastSeenAt > TOUCH_INTERVAL_MS
      existing.session = credential.session
      existing.baseUrl = credential.baseUrl
      existing.serviceUrl = credential.serviceUrl
      existing.expiresAt = credential.expiresAt
      if (credential.deviceId !== undefined) existing.deviceId = credential.deviceId
      existing.lastSeenAt = at
      // A session the user just signed in again is healthy by construction.
      if (changed) delete existing.lastCheck
      if (changed || stale) await this.save(members)
      return existing
    })
  }

  /** The stored credential for one member, or `undefined` when unknown/expired. */
  async credential(userId: string): Promise<LoomyCredential | undefined> {
    const members = await this.ensureLoaded()
    const member = members.find(entry => entry.userId === userId)
    if (member === undefined) return undefined
    return {
      userId: member.userId,
      session: member.session,
      baseUrl: member.baseUrl,
      serviceUrl: member.serviceUrl,
      expiresAt: member.expiresAt,
      ...(member.deviceId === undefined ? {} : { deviceId: member.deviceId }),
      source: 'pool',
    }
  }

  async remove(userId: string): Promise<boolean> {
    return this.queue(async () => {
      const members = await this.ensureLoaded()
      const index = members.findIndex(member => member.userId === userId)
      if (index < 0) return false
      members.splice(index, 1)
      await this.save(members)
      return true
    })
  }

  /** Drop a token the gateway rejected, so it stops riding every request. */
  async markRejected(userId: string, reason: string): Promise<void> {
    await this.queue(async () => {
      const members = await this.ensureLoaded()
      const member = members.find(entry => entry.userId === userId)
      if (member === undefined) return
      member.lastCheck = { at: this.now(), ok: false, error: reason }
      await this.save(members)
    })
  }

  /**
   * Read one member's balance with its own token.
   *
   * This is the pool's only verification: the card can then say "可用，还剩 N
   * 积分" instead of "不知道" for an account Loomy is not currently signed into.
   */
  async test(userId: string, options: { session?: string } = {}): Promise<PoolCheck> {
    const credential = options.session === undefined ? await this.credential(userId) : undefined
    const resolved: LoomyCredential | undefined = credential ?? (options.session === undefined
      ? undefined
      : {
          userId,
          session: options.session,
          baseUrl: 'https://loomyad.xunfei.cn/api/v1',
          serviceUrl: 'https://loomy.xunfei.cn',
          expiresAt: Number.MAX_SAFE_INTEGER,
          source: 'pool',
        })
    if (resolved === undefined) throw new AccountPoolError('账号池里没有这个成员')
    let check: PoolCheck
    if (resolved.expiresAt <= this.now()) {
      check = { at: this.now(), ok: false, error: '会话已过期，请在 Loomy 里重新登录后刷新' }
    } else {
      try {
        const snapshot = await readUsage(resolved, this.fetcher === undefined ? {} : { fetchImpl: this.fetcher })
        check = { at: this.now(), ok: true, balance: snapshot.balance.total }
      } catch (error) {
        check = { at: this.now(), ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
    await this.queue(async () => {
      const members = await this.ensureLoaded()
      const member = members.find(entry => entry.userId === userId)
      if (member === undefined) return
      member.lastCheck = check
      await this.save(members)
    })
    return check
  }

  /** Rename a member (display only). */
  async rename(userId: string, label: string): Promise<boolean> {
    return this.queue(async () => {
      const members = await this.ensureLoaded()
      const member = members.find(entry => entry.userId === userId)
      if (member === undefined) return false
      const trimmed = label.trim().slice(0, 40)
      if (trimmed === '') delete member.label
      else member.label = trimmed
      await this.save(members)
      return true
    })
  }

  private async save(members: PoolMember[]): Promise<void> {
    const payload: PoolFile = { version: FILE_VERSION, members }
    try {
      await this.atRest.write(this.file, payload)
    } catch (error) {
      throw new AccountPoolError('写入账号池失败', { cause: error })
    }
  }
}

/** Keep only rows this build can use; a hand-edited file must not crash a request. */
function validMembers(file: PoolFile | undefined): PoolMember[] {
  if (file === undefined || file.version !== FILE_VERSION || !Array.isArray(file.members)) return []
  const seen = new Set<string>()
  const members: PoolMember[] = []
  for (const row of file.members) {
    if (row === null || typeof row !== 'object') continue
    const value = row as Partial<PoolMember>
    if (typeof value.userId !== 'string' || value.userId === '' || seen.has(value.userId)) continue
    if (typeof value.session !== 'string' || value.session === '') continue
    if (typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt)) continue
    seen.add(value.userId)
    members.push({
      userId: value.userId,
      session: value.session,
      baseUrl: typeof value.baseUrl === 'string' ? value.baseUrl : 'https://loomyad.xunfei.cn/api/v1',
      serviceUrl: typeof value.serviceUrl === 'string' ? value.serviceUrl : 'https://loomy.xunfei.cn',
      expiresAt: value.expiresAt,
      ...(typeof value.deviceId === 'string' && value.deviceId !== '' ? { deviceId: value.deviceId } : {}),
      ...(typeof value.label === 'string' && value.label !== '' ? { label: value.label } : {}),
      addedAt: typeof value.addedAt === 'number' ? value.addedAt : 0,
      lastSeenAt: typeof value.lastSeenAt === 'number' ? value.lastSeenAt : 0,
      ...(isCheck(value.lastCheck) ? { lastCheck: value.lastCheck } : {}),
    })
  }
  return members
}

function isCheck(value: unknown): value is PoolCheck {
  if (value === null || typeof value !== 'object') return false
  const check = value as Partial<PoolCheck>
  return typeof check.at === 'number' && typeof check.ok === 'boolean'
}
