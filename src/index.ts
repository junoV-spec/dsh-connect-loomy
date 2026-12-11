import { dirname, join } from 'node:path'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-tools'
import { CredentialError, LoomyCredentialStore, type LoomyCredential, type LoomyCredentialStatus } from './auth.ts'
import { fetchCatalogSnapshot, readCachedCatalog, readCachedSnapshot, type LoomyModel } from './catalog.ts'
import { normalizeImageModels, type LoomyImageModel } from './image.ts'
import { createLoomyDrawImageTool, sessionCwdOf } from './image-tool.ts'
import { createLoomyAdapter, LOOMY_PROVIDER, LOOMY_PROVIDER_DISPLAY_NAME, toDiscoveredModel, type LoomyCatalogHandle } from './adapter.ts'
import { createLoomyShim, type LoomyShim } from './shim.ts'
import { readUsage } from './usage.ts'
import { dshHome, loomyPaths } from './paths.ts'
import { registerLoomyRoutes, type CheckInStatus, type LoomyStatus, type PoolStatus } from './web.ts'
import { selectModels } from './select.ts'
import { LoomyAccountPool } from './pool.ts'
import { businessDateOf, claimDailyCheckIn, type CheckInOutcome } from './checkin.ts'

export { selectModels } from './select.ts'

/** Stable plugin name; also the settings namespace fallback. */
export const name = 'dsh-connect-loomy'
export const inject = ['llm']

/**
 * `dsh-connect-loomy` — Host half.
 *
 * SCOPE. The plugin owns one provider route (`loomy`), one credential reader,
 * one read-only usage feed, an account pool of sessions the user has actually
 * signed into, and an opt-in daily claim. It reads Loomy's own credential cache;
 * it never writes into the Loomy install, never signs in for the user, never
 * solves a captcha, and never falls back to another provider's account or
 * budget. Two connector plugins side by side coexist because each only acts on
 * its own route.
 */

/** Built-in last resort. Only ids Loomy's catalog has served, with conservative windows. */
const FALLBACK_MODELS: readonly LoomyModel[] = [
  { id: 'spark-x2.6', name: 'Spark X2.6', inputTypes: ['text'], contextWindow: 1_048_576, maxTokens: 131_072 },
  { id: 'deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash', inputTypes: ['text', 'image'], contextWindow: 1_048_576, maxTokens: 384_000 },
  { id: 'Hy4-Flash', name: 'Hy4 Flash', inputTypes: ['text', 'image'], contextWindow: 1_000_000, maxTokens: 64_000 },
  { id: 'GLM-5.3-Flash', name: 'GLM-5.3 Flash', inputTypes: ['text', 'image'], contextWindow: 1_048_576, maxTokens: 131_072 },
  { id: 'qwen3.8-flash', name: 'Qwen3.8 Flash', inputTypes: ['text', 'image'], contextWindow: 1_000_000, maxTokens: 131_072 },
  { id: 'auto', name: '自动', inputTypes: ['text', 'image'], contextWindow: 1_048_576, maxTokens: 384_000 },
]

export interface Config {
  /** Master switch: off withdraws the provider from DSH entirely. */
  enabled: boolean
  /** Serve only these ids; empty serves the whole directory. */
  enabledModelIds: string[]
  /**
   * A model-session token pasted by the user. Necessary only where the system
   * key store cannot be read (Linux, or a moved install); it always wins over
   * the local cache.
   */
  manualSession: string
  /** Optional `X-Loomy-Device-ID` override. */
  manualDeviceId: string
  /** Opt-in: lets the model call `loomy_draw_image`, which spends points per picture. */
  drawImageEnabled: boolean
  /** Image model used when the caller does not name one; empty picks the first. */
  imageModelId: string
  /**
   * Pin requests to one pooled account (its `userId`). Empty follows whatever
   * Loomy is signed into right now — the behaviour every earlier version had.
   */
  activeAccountId: string
  /**
   * Opt-in: try the daily check-in once a day. It NEVER solves a captcha: when
   * the risk engine asks for verification the card says so and the user collects
   * in Loomy. Off by default because it spends the user's one claim per day if
   * the account is not the one they meant.
   */
  autoCheckIn: boolean
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true).description('是否把 Loomy 模型接入 DSH。关闭后 provider 会从模型选择器里撤掉。'),
  enabledModelIds: z.array(z.string()).default([]).description('只启用这些模型 id；留空表示启用目录里的全部模型。'),
  manualSession: z.string().default('').description('可选：手动填入 Loomy 模型会话令牌（本机安全存储读不到时使用）。'),
  manualDeviceId: z.string().default('').description('可选：覆盖 X-Loomy-Device-ID。'),
  drawImageEnabled: z.boolean().default(false).description('允许模型自主调用 loomy_draw_image 生图。每张真实扣积分，默认关闭。'),
  imageModelId: z.string().default('').description('默认生图模型 id；留空使用目录里的第一个图片模型。'),
  activeAccountId: z.string().default('').description('固定使用账号池里的某个 userId；留空表示跟随 Loomy 当前登录的账号。'),
  autoCheckIn: z.boolean().default(false).description('每天自动尝试一次签到领取。需要验证码时不会代填，只提示去 Loomy 里领取。'),
})

/** The namespace the host actually serves: the Loader entry id when there is one. */
export function settingsNamespaceOf(ctx: unknown): string {
  const id = (ctx as { fiber?: { entry?: { options?: { id?: unknown } } } })?.fiber?.entry?.options?.id
  return typeof id === 'string' && id !== '' ? id : name
}

class MemoryCatalog implements LoomyCatalogHandle {
  private models: readonly LoomyModel[] = []

  current(): readonly LoomyModel[] {
    return this.models
  }

  set(models: readonly LoomyModel[]): void {
    this.models = models
  }
}

/** The newest check-in attempt, kept across restarts so a day is not retried in a loop. */
interface CheckInLog {
  version: 1
  attempts: Array<{
    date: string
    at: number
    userId: string
    outcome: CheckInOutcome['status']
    amount?: number
    message?: string
  }>
}

const CHECK_IN_HISTORY = 40

async function readCheckInLog(file: string): Promise<CheckInLog> {
  try {
    const value = JSON.parse(await readFile(file, 'utf8')) as Partial<CheckInLog>
    if (value.version !== 1 || !Array.isArray(value.attempts)) return { version: 1, attempts: [] }
    return { version: 1, attempts: value.attempts.filter(row => row !== null && typeof row === 'object') as CheckInLog['attempts'] }
  } catch {
    return { version: 1, attempts: [] }
  }
}

async function writeCheckInLog(file: string, log: CheckInLog): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ version: 1, attempts: log.attempts.slice(0, CHECK_IN_HISTORY) }, null, 2), 'utf8')
}

export function apply(ctx: Context, config: Config): void {
  const settingsNs = settingsNamespaceOf(ctx)
  const current = (): Config => config
  const paths = loomyPaths()
  const store = new LoomyCredentialStore({
    paths,
    manualSession: () => current().manualSession,
    manualDeviceId: () => current().manualDeviceId,
    logger: ctx.logger,
  })

  // Pool state is plugin state, not Loomy's: it lives under DSH's home so it
  // survives a plugin reinstall and never touches the Loomy install.
  const stateDirectory = join(dshHome(), 'dsh-connect-loomy')
  const pool = new LoomyAccountPool({ directory: stateDirectory, logger: ctx.logger })
  const checkInFile = join(stateDirectory, 'checkin.json')
  // The card's "固定账号" switch is plugin state, not plugin CONFIG: writing a
  // settings document from the browser half needs a form round-trip for one
  // boolean-ish value, and this file is one word. A non-empty
  // `activeAccountId` in the config still wins, so a config edit can always
  // override what the card last clicked.
  const prefsFile = join(stateDirectory, 'prefs.json')
  let prefs: { autoCheckIn: boolean } = { autoCheckIn: false }
  void readFile(prefsFile, 'utf8')
    .then(text => {
      const value = JSON.parse(text) as { autoCheckIn?: unknown }
      if (typeof value.autoCheckIn === 'boolean') prefs = { autoCheckIn: value.autoCheckIn }
    })
    .catch(() => {})
  const activeFile = join(stateDirectory, 'active.json')
  let pinnedAccount = ''
  void readFile(activeFile, 'utf8')
    .then(text => {
      const value = JSON.parse(text) as { userId?: unknown }
      if (typeof value.userId === 'string') pinnedAccount = value.userId.trim()
    })
    .catch(() => {})
  let checkInLog: CheckInLog = { version: 1, attempts: [] }
  const checkInReady = readCheckInLog(checkInFile)
    .then(log => { checkInLog = log })
    .catch(() => {})

  const catalog = new MemoryCatalog()
  let imageModels: readonly LoomyImageModel[] = []
  const imagePrices = new Map<string, number>()
  const version = '0.3.2'

  /**
   * The credential the next upstream request presents.
   *
   * Order matters: the LOCAL session is always read first, because Loomy rotates
   * that token and the pool may still hold the previous one. A pinned account is
   * only consulted when it is a different account than the local one, so pinning
   * "the account I am already signed into" keeps following the rotation.
   */
  const activeAccountId = (): string => current().activeAccountId.trim() || pinnedAccount

  /**
   * Whether the daily claim runs by itself.
   *
   * The settings form's `autoCheckIn` is the documented switch, but a switch the
   * user has to leave the card to flip is a switch nobody flips. The card writes
   * this file instead, and the config only ever FORCES it on (a settings document
   * that says `true` wins, one that says `false` defers to the card).
   */
  const autoCheckIn = (): boolean => current().autoCheckIn || prefs.autoCheckIn

  const resolveCredential = async (): Promise<LoomyCredential> => {
    const pinned = activeAccountId()
    let local: LoomyCredential | undefined
    let localError: unknown
    try {
      local = await store.current()
    } catch (error) {
      localError = error
    }
    if (local !== undefined && local.source === 'local-cache') {
      // Every successful local read is an account sighting: switching accounts
      // in Loomy and refreshing here is the whole "add a member" flow.
      void pool.record(local).catch(() => {})
    }
    if (pinned !== '' && (local === undefined || local.userId !== pinned)) {
      const member = await pool.credential(pinned)
      if (member !== undefined) {
        if (member.expiresAt !== 0 && member.expiresAt <= Date.now() + 30_000) {
          throw new CredentialError('CREDENTIAL_EXPIRED', `账号池里 ${pinned} 的会话已过期。在 Loomy 里登录该账号后刷新即可更新，或改用跟随本机登录。`)
        }
        return member
      }
    }
    if (local !== undefined) return local
    throw localError instanceof Error
      ? localError
      : new CredentialError('CREDENTIAL_MISSING', `没有找到 Loomy 的登录凭证：${paths.sessionFile}。请先在 Loomy 里登录并发送一条消息。`)
  }

  /** Non-throwing credential view for the card, honouring the pin. */
  const credentialStatus = async (): Promise<LoomyCredentialStatus> => {
    try {
      const credential = await resolveCredential()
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

  let shim: LoomyShim | undefined
  let adapter: ReturnType<typeof createLoomyAdapter> | undefined
  let providerRegistered = false
  let registrationError: string | undefined
  let catalogSource: LoomyStatus['catalogSource'] = 'fallback'
  let lastError: string | undefined

  const seeded = (async () => {
    const cached = await readCachedSnapshot(paths)
    for (const image of cached.images) {
      if (image.pointsPerImage !== undefined) imagePrices.set(image.id, image.pointsPerImage)
    }
    imageModels = cached.images
    if (cached.chat.length > 0) {
      catalog.set(selectModels(cached.chat, current().enabledModelIds))
      catalogSource = 'cache'
    } else {
      catalog.set(selectModels(FALLBACK_MODELS, current().enabledModelIds))
    }
  })()

  const refreshCatalog = async (signal?: AbortSignal): Promise<void> => {
    await seeded
    try {
      const credential = await resolveCredential()
      const snapshot = await fetchCatalogSnapshot({
        baseUrl: credential.baseUrl,
        session: credential.session,
        ...(credential.deviceId === undefined ? {} : { deviceId: credential.deviceId }),
        ...(signal === undefined ? {} : { signal }),
      })
      imageModels = snapshot.images.map(image => ({
        ...image,
        ...(image.pointsPerImage === undefined && imagePrices.has(image.id) ? { pointsPerImage: imagePrices.get(image.id) as number } : {}),
      }))
      if (snapshot.chat.length > 0) {
        catalog.set(selectModels(snapshot.chat, current().enabledModelIds))
        catalogSource = 'gateway'
        lastError = undefined
        return
      }
      lastError = 'Loomy 模型目录为空'
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      const cached = await readCachedSnapshot(paths)
      imageModels = cached.images
      if (cached.chat.length > 0) {
        catalog.set(selectModels(cached.chat, current().enabledModelIds))
        catalogSource = 'cache'
      } else if (catalog.current().length === 0) {
        catalog.set(selectModels(FALLBACK_MODELS, current().enabledModelIds))
        catalogSource = 'fallback'
      }
    }
  }

  const poolStatus = async (credential: LoomyCredentialStatus): Promise<PoolStatus> => {
    const members = await pool.views(credential.userId)
    return {
      members,
      activeAccountId: activeAccountId(),
      ...(pool.error === undefined ? {} : { error: pool.error }),
    }
  }

  const checkInStatus = (usage: LoomyStatus['usage']): CheckInStatus => {
    const attempt = checkInLog.attempts[0]
    return {
      auto: autoCheckIn(),
      autoLocked: current().autoCheckIn,
      ...(usage?.balance.dailyCheckIn === undefined ? {} : { today: usage.balance.dailyCheckIn }),
      ...(attempt === undefined
        ? {}
        : {
            lastAttempt: {
              at: attempt.at,
              userId: attempt.userId,
              outcome: attempt.outcome,
              ...(attempt.amount === undefined ? {} : { amount: attempt.amount }),
              ...(attempt.message === undefined ? {} : { message: attempt.message }),
            },
          }),
    }
  }

  const status = async (): Promise<LoomyStatus> => {
    await seeded
    // The log decides whether today's claim is settled, so the card must not
    // render a "没试过" state from a read that is still in flight.
    await checkInReady
    const credential = await credentialStatus()
    let usage: LoomyStatus['usage']
    let usageError: string | undefined
    if (credential.available) {
      try {
        usage = await readUsage(await resolveCredential())
      } catch (error) {
        usageError = error instanceof Error ? error.message : String(error)
      }
    }
    return {
      credential,
      models: [...catalog.current()],
      images: { enabled: current().drawImageEnabled, models: [...imageModels] },
      catalogSource,
      ...(usage === undefined ? {} : { usage }),
      ...(usageError === undefined ? {} : { usageError }),
      ...(lastError === undefined ? {} : { catalogError: lastError }),
      provider: { registered: providerRegistered, ...(registrationError === undefined ? {} : { error: registrationError }) },
      paths: { home: paths.home, session: paths.sessionFile },
      pool: await poolStatus(credential),
      checkin: checkInStatus(usage),
      version,
    }
  }

  const refreshAll = async (): Promise<LoomyStatus> => {
    store.invalidate()
    await refreshCatalog()
    if (shim !== undefined) adapter?.invalidate()
    return status()
  }

  const recordAccount = async (): Promise<LoomyStatus> => {
    store.invalidate()
    const local = await store.current()
    if (local.source !== 'local-cache') throw new Error('当前用的是手动粘贴的令牌，无法登记为账号池成员；请改用 Loomy 本机登录。')
    await pool.record(local)
    return status()
  }

  const testAccount = async (userId: string): Promise<LoomyStatus> => {
    if (userId === '') throw new Error('缺少 userId')
    await pool.test(userId)
    return status()
  }

  const removeAccount = async (userId: string): Promise<LoomyStatus> => {
    if (userId === '') throw new Error('缺少 userId')
    if (userId === activeAccountId()) throw new Error('这个账号正被固定使用，先取消固定再删除。')
    await pool.remove(userId)
    return status()
  }

  const activateAccount = async (userId: string): Promise<LoomyStatus> => {
    const next = userId.trim()
    if (next !== '' && (await pool.credential(next)) === undefined) throw new Error('账号池里没有这个成员')
    pinnedAccount = next
    await mkdir(stateDirectory, { recursive: true })
    await writeFile(activeFile, JSON.stringify({ userId: next }, null, 2), 'utf8')
    // A pin change changes which credential the next request presents, so the
    // adapter's memoized profile must be rebuilt rather than kept.
    store.invalidate()
    adapter?.invalidate()
    return status()
  }

  const renameAccount = async (userId: string, label: string): Promise<LoomyStatus> => {
    if (userId === '') throw new Error('缺少 userId')
    await pool.rename(userId, label)
    return status()
  }

  const setPrefs = async (input: { autoCheckIn?: boolean | undefined }): Promise<LoomyStatus> => {
    if (typeof input.autoCheckIn === 'boolean') {
      if (current().autoCheckIn && !input.autoCheckIn) throw new Error('自动签到已在插件设置里固定打开，请先在设置里关掉。')
      prefs = { autoCheckIn: input.autoCheckIn }
      await mkdir(stateDirectory, { recursive: true })
      await writeFile(prefsFile, JSON.stringify(prefs, null, 2), 'utf8')
    }
    return status()
  }

  const runCheckIn = async (): Promise<{ outcome: CheckInOutcome; userId: string }> => {
    await checkInReady
    const credential = await resolveCredential()
    const outcome = await claimDailyCheckIn(credential)
    const attempt: CheckInLog['attempts'][number] = {
      date: businessDateOf(),
      at: Date.now(),
      userId: credential.userId,
      outcome: outcome.status,
      ...(outcome.status === 'claimed' ? { amount: outcome.amount } : {}),
      ...(outcome.status === 'verification-required' || outcome.status === 'rejected' ? { message: outcome.message } : {}),
    }
    checkInLog = { version: 1, attempts: [attempt, ...checkInLog.attempts].slice(0, CHECK_IN_HISTORY) }
    await writeCheckInLog(checkInFile, checkInLog).catch(() => {})
    return { outcome, userId: credential.userId }
  }

  const checkIn = async (): Promise<LoomyStatus> => {
    await runCheckIn()
    return status()
  }

  /**
   * The automatic claim.
   *
   * Two rules keep it honest: it never runs twice for the same business day once
   * the day is settled (claimed, or a captcha was asked for), and it never
   * touches anything but the account requests currently resolve to. A pin to a
   * pooled account therefore decides whose points are collected.
   */
  const autoCheckInOnce = async (): Promise<void> => {
    if (!autoCheckIn()) return
    const today = businessDateOf()
    const settled = checkInLog.attempts.some(row =>
      row.date === today && (row.outcome === 'claimed' || row.outcome === 'verification-required' || row.outcome === 'already'))
    if (settled) return
    try {
      const verdict = await runCheckIn()
      ctx.logger.info(`dsh-connect-loomy: 自动签到 ${verdict.userId} → ${verdict.outcome.status}`)
    } catch (error) {
      ctx.logger.warn?.('dsh-connect-loomy: 自动签到失败', error)
    }
  }

  interface SettingsShapes {
    configure: (presentation: { auto?: boolean }, owner?: unknown) => () => void
  }
  ctx.inject(['settings'], settingsCtx => {
    const settings = settingsCtx.settings as unknown as SettingsShapes
    ctx.effect(() => settings.configure({ auto: true }, ctx.fiber))
  })

  // `webServer` is an optional service: register through `inject` so a host
  // without the web app keeps the provider and merely loses the card's feed.
  ctx.inject(['webServer'], webCtx => {
    registerLoomyRoutes(webCtx, {
      status,
      refresh: refreshAll,
      recordAccount,
      testAccount,
      removeAccount,
      renameAccount,
      activateAccount,
      setPrefs,
      checkIn,
      version,
    })
  })

  // A switched-off provider is not registered at all: an empty route would
  // still show up as a broken provider in the picker, and a route nobody asked
  // for is exactly what `enabled` exists to prevent.
  if (!current().enabled) {
    ctx.logger.info('dsh-connect-loomy: disabled by configuration; provider not registered')
    return
  }

  void (async () => {
    await seeded
    shim = createLoomyShim({
      store: { current: resolveCredential },
      logger: ctx.logger,
      onRejected: (credential, message) => {
        // Only a POOLED token is retired: the local session is Loomy's to
        // rotate, and the 401 message already tells the user to log in again.
        if (credential.source === 'pool') void pool.markRejected(credential.userId, message).catch(() => {})
      },
    })
    await shim.ready
    adapter = createLoomyAdapter({
      shim,
      catalog,
      resolveAttachments: () => ctx.get('attachments'),
    })
    let handle: ReturnType<typeof ctx.llm.registerAdapter>
    try {
      handle = ctx.llm.registerAdapter([LOOMY_PROVIDER], adapter.adapter)
      providerRegistered = true
    } catch (error) {
      registrationError = error instanceof Error ? error.message : String(error)
      throw error
    }
    ctx.effect(() => () => {
      handle()
      adapter?.invalidate()
      void shim?.close()
    }, 'dsh-connect-loomy: provider route')

    ctx.llm.registerModelDiscovery(settingsNs, async (request, signal) => {
      if (request.provider !== LOOMY_PROVIDER) return []
      if (catalog.current().length === 0) await refreshCatalog(signal ?? undefined)
      return catalog.current().map(toDiscoveredModel)
    })
    // The image tool is opt-in because every call spends points. A disabled
    // tool is absent from the model's tool list entirely; it must never exist
    // as a call that always fails.
    if (current().drawImageEnabled) {
      ctx.inject(['tools'], toolsCtx => {
        const tool = createLoomyDrawImageTool({
          credential: () => resolveCredential(),
          models: () => imageModels,
          modelId: () => current().imageModelId,
          cwdOf: sessionCwdOf,
        })
        const dispose = toolsCtx.tools.register(tool as unknown as Parameters<typeof toolsCtx.tools.register>[0])
        toolsCtx.effect(() => () => dispose(), 'dsh-connect-loomy: draw image tool')
      })
    }

    ctx.llm.registerConfigurableProviders([{
      provider: LOOMY_PROVIDER,
      displayName: LOOMY_PROVIDER_DISPLAY_NAME,
      settingsNs,
      settingsPath: [],
      declared: false,
    }])

    // Serve once at startup, then let the card's refresh button (and the host's
    // own model-discovery refresh) reach the gateway. A polling loop would spend
    // the user's session on a clock they never asked for.
    void refreshCatalog().then(() => adapter?.invalidate()).catch(() => {})

    // The daily claim is the one thing that WANTS a clock: a reward is per day.
    // A minute's delay keeps startup fast; four-hour ticks re-check in case the
    // machine slept through the first attempt.
    // The tick runs whether or not the switch is on: the card can flip it at any
    // time (`prefs.json`), and a timer created only at registration would make
    // that flip take effect after a restart. Every tick asks the switch and the
    // day's log, so an off switch costs one boolean.
    ctx.effect(() => {
      const first = setTimeout(() => { void autoCheckInOnce().catch(() => {}) }, 60_000)
      first.unref?.()
      const repeat = setInterval(() => { void autoCheckInOnce().catch(() => {}) }, 15 * 60_000)
      repeat.unref?.()
      return () => {
        clearTimeout(first)
        clearInterval(repeat)
      }
    }, 'dsh-connect-loomy: daily check-in timer')

    ctx.logger.info(`dsh-connect-loomy: provider "loomy" registered (captured ${catalog.current().length} models from ${catalogSource})`)
  })().catch((error: unknown) => {
    ctx.logger.error('dsh-connect-loomy: provider registration failed', error)
  })
}
