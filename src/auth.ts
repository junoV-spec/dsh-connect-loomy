import { readFile, stat } from 'node:fs/promises'
import { dshHome, loomyPaths, type LoomyPaths } from './paths.ts'
import { decryptSafeStoragePayload, resolveStorageKey, SafeStorageError } from './safe-storage.ts'

/** The credential one request to Loomy's model gateway presents. */
export interface LoomyCredential {
  /** Stable account id Loomy uses (`userId`). Never a secret. */
  userId: string
  /** The model-session bearer. Short-lived; never logged or written by us. */
  session: string
  /** Model gateway base, normally `https://loomyad.xunfei.cn/api/v1`. */
  baseUrl: string
  /** Account service origin, normally `https://loomy.xunfei.cn` (points live here). */
  serviceUrl: string
  /** Epoch ms the gateway stops accepting `session`. */
  expiresAt: number
  /** `X-Loomy-Device-ID`, when the install has one. */
  deviceId?: string
  /** Where the credential came from — the card says so, because "why does this say expired" depends on it. */
  source: 'local-cache' | 'manual' | 'pool'
}

export interface LoomyCredentialStatus {
  available: boolean
  source?: 'local-cache' | 'manual' | 'pool'
  userId?: string
  expiresAt?: number
  expired?: boolean
  reason?: string
}

export class CredentialError extends Error {
  readonly code: 'CREDENTIAL_MISSING' | 'CREDENTIAL_EXPIRED' | 'CREDENTIAL_UNREADABLE'

  constructor(code: CredentialError['code'], message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'CredentialError'
    this.code = code
  }
}

interface CachedCredentialRecord {
  version: number
  account: { userId?: string; serviceUrl?: string }
  checkedAt: number
  value: {
    userId?: string
    session?: string
    baseUrl?: string
    expiresAt?: number
    deviceId?: string
  }
}

const DEFAULT_BASE_URL = 'https://loomyad.xunfei.cn/api/v1'
const DEFAULT_SERVICE_URL = 'https://loomy.xunfei.cn'
/** Renew a little before the gateway does, so a request never rides an expiring token. */
const EXPIRY_SKEW_MS = 30_000

export interface CredentialStoreOptions {
  paths?: LoomyPaths
  /** A token the user pasted into the settings card. Wins over the local file. */
  manualSession?: () => string | undefined
  /** Optional device id override; otherwise the install's `device-id` is used. */
  manualDeviceId?: () => string | undefined
  platform?: NodeJS.Platform
  /** Test seams. */
  readFileImpl?: (path: string) => Promise<Buffer>
  statImpl?: (path: string) => Promise<{ mtimeMs: number; size: number }>
  now?: () => number
  /** Test seam: resolve the OS storage key without touching DPAPI/Keychain. */
  resolveKey?: (localStatePath: string) => Promise<Buffer>
  logger?: { warn(...args: unknown[]): void }
}

/**
 * Reads Loomy's locally signed-in model credential.
 *
 * The file is a **cache**, not a store this plugin owns: Loomy rewrites it
 * whenever it mints a fresh model-session, so the store re-reads on mtime/size
 * change and never writes to it. Decryption is memoized by file version because
 * the DPAPI round-trip is the expensive half.
 */
export class LoomyCredentialStore {
  private readonly options: CredentialStoreOptions
  private readonly paths: LoomyPaths
  private cache: { stamp: string; credential: LoomyCredential } | undefined

  constructor(options: CredentialStoreOptions = {}) {
    this.options = options
    this.paths = options.paths ?? loomyPaths()
  }

  get home(): string {
    return this.paths.home
  }

  /** DSH home, exposed for the card's diagnostics. */
  get dshHome(): string {
    return dshHome()
  }

  private get read(): (path: string) => Promise<Buffer> {
    return this.options.readFileImpl ?? (async path => readFile(path))
  }

  private get statOf(): (path: string) => Promise<{ mtimeMs: number; size: number }> {
    return this.options.statImpl ?? (async path => stat(path))
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private async stampOf(): Promise<string | undefined> {
    try {
      const info = await this.statOf(this.paths.sessionFile)
      return `${info.mtimeMs}:${info.size}`
    } catch {
      return undefined
    }
  }

  private async readDeviceId(): Promise<string | undefined> {
    const manual = this.options.manualDeviceId?.()?.trim()
    if (manual !== undefined && manual !== '') return manual
    try {
      const value = (await this.read(this.paths.deviceIdFile)).toString('utf8').trim()
      return /^[A-Za-z0-9][A-Za-z0-9._~-]{0,63}$/.test(value) ? value : undefined
    } catch {
      return undefined
    }
  }

  /** The manual token, if the user pasted one. Never persisted by us. */
  private manualCredential(): LoomyCredential | undefined {
    const session = this.options.manualSession?.()?.trim()
    if (session === undefined || session === '') return undefined
    return {
      userId: 'manual',
      session,
      baseUrl: DEFAULT_BASE_URL,
      serviceUrl: DEFAULT_SERVICE_URL,
      // A pasted token has no expiry we can verify; let the gateway answer 401
      // instead of inventing a deadline.
      expiresAt: this.now() + 365 * 24 * 60 * 60 * 1000,
      source: 'manual',
    }
  }

  private async readLocal(): Promise<LoomyCredential> {
    let bytes: Buffer
    try {
      bytes = await this.read(this.paths.sessionFile)
    } catch (error) {
      throw new CredentialError('CREDENTIAL_MISSING', `没有找到 Loomy 的登录凭证：${this.paths.sessionFile}。请先在 Loomy 里登录并发送一条消息。`, { cause: error })
    }
    const key = await (this.options.resolveKey?.(this.paths.localState) ?? resolveStorageKey({
      localStatePath: this.paths.localState,
      ...(this.options.platform === undefined ? {} : { platform: this.options.platform }),
    }))
    let record: CachedCredentialRecord
    try {
      record = JSON.parse(decryptSafeStoragePayload(bytes, key)) as CachedCredentialRecord
    } catch (error) {
      if (error instanceof SafeStorageError) throw new CredentialError('CREDENTIAL_UNREADABLE', error.message, { cause: error })
      throw new CredentialError('CREDENTIAL_UNREADABLE', 'Loomy 凭证内容不是合法 JSON', { cause: error })
    }
    const value = record?.value
    if (typeof value?.session !== 'string' || value.session === '' || typeof value.userId !== 'string') {
      throw new CredentialError('CREDENTIAL_UNREADABLE', 'Loomy 凭证缺少 session 或 userId')
    }
    if (typeof value.baseUrl !== 'string' || !/^https?:\/\//.test(value.baseUrl)) {
      throw new CredentialError('CREDENTIAL_UNREADABLE', 'Loomy 凭证缺少合法的服务地址')
    }
    const deviceId = await this.readDeviceId()
    return {
      userId: value.userId,
      session: value.session,
      baseUrl: value.baseUrl.replace(/\/+$/, ''),
      serviceUrl: typeof record.account?.serviceUrl === 'string' && /^https?:\/\//.test(record.account.serviceUrl)
        ? record.account.serviceUrl.replace(/\/+$/, '')
        : DEFAULT_SERVICE_URL,
      expiresAt: Number.isFinite(value.expiresAt) ? Number(value.expiresAt) : 0,
      ...(deviceId === undefined ? {} : { deviceId }),
      source: 'local-cache',
    }
  }

  /** The current credential, decrypted at most once per file version. */
  async current(): Promise<LoomyCredential> {
    const manual = this.manualCredential()
    if (manual !== undefined) return manual
    const stamp = await this.stampOf()
    if (stamp === undefined) {
      throw new CredentialError('CREDENTIAL_MISSING', `没有找到 Loomy 的登录凭证：${this.paths.sessionFile}。请先在 Loomy 里登录并发送一条消息。`)
    }
    if (this.cache?.stamp === stamp) return this.assertFresh(this.cache.credential)
    const credential = await this.readLocal()
    this.cache = { stamp, credential }
    return this.assertFresh(credential)
  }

  private assertFresh(credential: LoomyCredential): LoomyCredential {
    if (credential.expiresAt !== 0 && credential.expiresAt <= this.now() + EXPIRY_SKEW_MS) {
      throw new CredentialError('CREDENTIAL_EXPIRED', `Loomy 模型会话已过期（${new Date(credential.expiresAt).toLocaleString('zh-CN')}）。在 Loomy 里随便发一条消息即可刷新，或在插件设置里填入新的会话令牌。`)
    }
    return credential
  }

  /** Non-throwing summary for the settings card and the status route. */
  async status(): Promise<LoomyCredentialStatus> {
    try {
      const credential = await this.current()
      return {
        available: true,
        source: credential.source,
        userId: credential.userId,
        expiresAt: credential.expiresAt,
        expired: false,
      }
    } catch (error) {
      if (error instanceof CredentialError) {
        return {
          available: false,
          ...(error.code === 'CREDENTIAL_EXPIRED' ? { expired: true } : {}),
          reason: error.message,
        }
      }
      return { available: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Drop memoized state, so the next read sees a rotated file. */
  invalidate(): void {
    this.cache = undefined
  }
}
