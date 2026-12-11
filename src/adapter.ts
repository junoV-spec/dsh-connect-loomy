import { createProvider } from '@earendil-works/pi-ai'
import type { Api, AuthContext, CredentialStore, Model, Provider } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { ReasoningEffortId, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { LlmModelInfo, LlmResolvedModelInfo, PreparedAdapterCall } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai'
import type { ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import { FALLBACK_CONTEXT_WINDOW, displayName, type LoomyModel } from './catalog.ts'
import type { LoomyShim } from './shim.ts'

/** Provider route this bundle owns. */
export const LOOMY_PROVIDER = 'loomy'
export const LOOMY_PROVIDER_DISPLAY_NAME = 'Loomy'

export const LOOMY_STREAM_IDLE_TIMEOUT_MS = 300_000

const INERT_AUTH: { credentials: CredentialStore; authContext: AuthContext } = {
  credentials: {
    async read() { return undefined },
    async list() { return [] },
    async modify() { throw new Error('dsh-connect-loomy has no pi-ai credential lifecycle') },
    async delete() {},
  },
  authContext: {
    async env() { return undefined },
    async fileExists() { return false },
  },
}

/**
 * Request-image bounds for the Loomy route.
 *
 * The gateway accepts OpenAI-style `image_url` parts. These are the host's own
 * defaults for one route: 20 MiB of inline base64 per request, a 4 MiB pixel
 * budget per deterministic version, and 1 MiB per image. DSH trims the oldest
 * images until a request fits instead of letting the gateway reject it, so the
 * numbers must be stated here — a hand-built resolved profile never runs the
 * host's defaulting step.
 */
const REQUEST_IMAGE_BUDGETS = {
  maxRequestImageBytes: 20_971_520,
  requestImagePixelBudget: 4_194_304,
  requestImageMaxBytes: 1_048_576,
} as const

/** Reasoning levels DSH may ask for, and the wire value this model uses. */
function thinkingLevelMap(model: LoomyModel): Record<string, string | null> | undefined {
  if (model.reasoningEfforts === undefined) return undefined
  const efforts = model.reasoningEfforts
  return {
    off: efforts.off ?? null,
    minimal: efforts.minimal ?? null,
    low: efforts.low ?? null,
    medium: efforts.medium ?? null,
    high: efforts.high ?? null,
    xhigh: efforts.xhigh ?? null,
    max: efforts.max ?? null,
  }
}

function toPiModel(info: LoomyModel, baseUrl: string, providerId: string): Model<Api> {
  const levels = thinkingLevelMap(info)
  return {
    id: info.id,
    name: displayName(info),
    api: 'openai-completions',
    provider: providerId,
    baseUrl,
    input: [...info.inputTypes].filter((type): type is 'text' | 'image' => type === 'text' || type === 'image'),
    // Billing is points, not dollars. Reporting zero keeps DSH's own token
    // meter from inventing a currency cost; the plugin's card shows points.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: levels !== undefined,
    ...(levels === undefined ? {} : { thinkingLevelMap: levels }),
    // Always a positive integer: DSH rejects a route whose resolved window is
    // not one, and that rejection takes the WHOLE provider offline.
    contextWindow: info.contextWindow > 0 ? info.contextWindow : FALLBACK_CONTEXT_WINDOW,
    ...(info.maxTokens === undefined ? {} : { maxTokens: info.maxTokens }),
    ...(levels === undefined ? {} : { compat: { supportsReasoningEffort: true, thinkingFormat: 'openai' } }),
  } as unknown as Model<Api>
}

export interface LoomyCatalogHandle {
  current(): readonly LoomyModel[]
  set(models: readonly LoomyModel[]): void
}

export interface LoomyAdapterOptions {
  shim: LoomyShim
  catalog: LoomyCatalogHandle
  /** Bearer the adapter presents to the shim (never the real Loomy token). */
  secret?: string
  provider?: string
  displayName?: string
  /** The user's saved per-model reasoning choice. */
  defaultEfforts?: () => Readonly<Record<string, string | undefined>>
  resolveAttachments?: () => AttachmentStore | undefined
}

export interface LoomyAdapter {
  adapter: PiAiAdapter
  /** Force the next read to rebuild the profile snapshot. */
  invalidate(): void
}

class LoomyAdapterImpl extends PiAiAdapter {
  private readonly defaultEffort: (model: string) => string | undefined

  constructor(options: ConstructorParameters<typeof PiAiAdapter>[0], defaultEffort: (model: string) => string | undefined) {
    super(options)
    this.defaultEffort = defaultEffort
  }

  /**
   * Advertise the level the model actually runs when the user picks nothing.
   *
   * The catalog states a default (`default_reasoning_effort`); DSH otherwise
   * shows `Default` and the user cannot tell which tier that is. The value is
   * only written when the model's own tier list contains it — naming a level a
   * model does not offer makes the kernel reject the request outright.
   */
  override async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    return this.advertiseDefaultEffort(await super.resolveModel(provider, model, signal))
  }

  override async prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall> {
    const call = await super.prepareCall(provider, model, signal)
    return { ...call, model: this.advertiseDefaultEffort(call.model) }
  }

  private advertiseDefaultEffort(info: LlmResolvedModelInfo): LlmResolvedModelInfo {
    if (info.reasoning === undefined) return info
    const effort = this.defaultEffort(info.id)
    if (effort === undefined) return info
    if (!info.reasoning.efforts.some(level => level.id === effort)) return info
    if (info.reasoning.defaultEffort === effort) return info
    return { ...info, reasoning: { ...info.reasoning, defaultEffort: ReasoningEffortId(effort) } }
  }
}

/**
 * Build the pi-ai adapter for the Loomy route.
 *
 * The provider points at the loopback shim (`…/v1`) rather than the gateway, so
 * the session can rotate between calls without rebuilding the provider, and the
 * real token never enters pi-ai's configuration.
 */
export function createLoomyAdapter(options: LoomyAdapterOptions): LoomyAdapter {
  const providerId = options.provider ?? LOOMY_PROVIDER
  const providerName = options.displayName ?? LOOMY_PROVIDER_DISPLAY_NAME
  const buildModels = (): Model<Api>[] =>
    options.catalog.current().map(info => toPiModel(info, `${options.shim.baseUrl()}`, providerId))

  const buildProfile = (): ResolvedPiAiProviderProfile => {
    const base = createProvider({
      id: providerId,
      name: providerName,
      auth: {
        apiKey: {
          name: 'Loomy loopback secret',
          async resolve({ credential }) {
            const apiKey = credential?.key
            return apiKey === undefined || apiKey.length === 0 ? undefined : { auth: { apiKey }, source: 'Loomy loopback' }
          },
        },
      },
      models: buildModels(),
      api: openAICompletionsApi(),
    })
    const provider: Provider = { ...base, getModels: () => buildModels() }
    return {
      provider: providerId,
      displayName: providerName,
      streamIdleTimeoutMs: LOOMY_STREAM_IDLE_TIMEOUT_MS,
      retryPolicy: resolveRetryPolicy(undefined, 'dsh-connect-loomy retryPolicy'),
      configuredMaxTokens: new Map(),
      modelErrors: new Map(),
      defaultContextWindow: FALLBACK_CONTEXT_WINDOW,
      ...REQUEST_IMAGE_BUDGETS,
      piProvider: provider,
    }
  }
  // Replacing (not mutating) the map is what makes the adapter's next profiles
  // read serve a directory a refresh has just replaced.
  let profiles = new Map<string, ResolvedPiAiProviderProfile>([[providerId, buildProfile()]])

  const defaultEffortOf = (model: string): string | undefined => {
    const info = options.catalog.current().find(entry => entry.id === model)
    if (info?.defaultEffort === undefined) return undefined
    return options.defaultEfforts?.()[model] ?? info.defaultEffort
  }

  const adapter = new LoomyAdapterImpl({
    profiles: () => profiles,
    auth: INERT_AUTH,
    resolveApiKey: async () => options.secret ?? options.shim.token(),
    ...(options.resolveAttachments === undefined ? {} : { resolveAttachments: options.resolveAttachments }),
  }, defaultEffortOf)

  return {
    adapter,
    invalidate() {
      profiles = new Map([[providerId, buildProfile()]])
    },
  }
}

/** One row for the host's discovery surface. */
export function toDiscoveredModel(model: LoomyModel): {
  id: string
  name: string
  contextWindow: number
  maxTokens?: number
  inputModalities: readonly ('text' | 'image')[]
} {
  return {
    id: model.id,
    name: displayName(model),
    contextWindow: model.contextWindow,
    ...(model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens }),
    inputModalities: model.inputTypes.filter((type): type is 'text' | 'image' => type === 'text' || type === 'image'),
  }
}

/** Catalog rows as the host's model picker wants them. */
export function toModelInfo(model: LoomyModel, provider = LOOMY_PROVIDER): LlmModelInfo {
  return {
    provider,
    id: model.id,
    name: displayName(model),
    ...(model.description === undefined ? {} : { description: model.description }),
    inputModalities: model.inputTypes.filter((type): type is 'text' | 'image' => type === 'text' || type === 'image'),
  }
}
