import { readFile } from 'node:fs/promises'
import { loomyPaths, type LoomyPaths } from './paths.ts'
import type { LoomyCredential } from './auth.ts'
import { normalizeImageModels, type LoomyImageModel } from './image.ts'

/** Input modalities Loomy's official chat gateway currently accepts. */
export type LoomyModality = 'text' | 'image' | 'audio' | 'video'

/** One model row as this plugin serves it (already filtered to chat models). */
export interface LoomyModel {
  id: string
  name: string
  description?: string
  /** Accepted input modalities; `text` is always present for a chat model. */
  inputTypes: readonly LoomyModality[]
  /** Context window in tokens; always a positive integer so DSH never rejects the route. */
  contextWindow: number
  /** Output cap, when the directory declares one. */
  maxTokens?: number
  /** Wire values for the reasoning levels this model actually offers (`off` included). */
  reasoningEfforts?: Partial<Record<LoomyReasoningLevel | 'off', string | null>>
  /** The level the model runs when the user picks nothing. */
  defaultEffort?: LoomyReasoningLevel
  /** Billing multiplier shown next to the name, when the directory publishes one. */
  multiplier?: number
  /** Points per million tokens, when published. */
  pricing?: LoomyTokenPricing
}

export type LoomyReasoningLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface LoomyTokenPricing {
  input_points_per_million_tokens: number
  output_points_per_million_tokens: number
  cached_input_points_per_million_tokens: number
}

/**
 * Directory sizes this plugin promises to serve. DSH rejects a route whose
 * resolved window is not a positive integer, and that rejection fails the
 * WHOLE provider, so a row the directory forgot to size still needs one.
 */
export const FALLBACK_CONTEXT_WINDOW = 128_000
export const MODELS_PATH = '/models'

/** A model Loomy's gateway can answer on the chat route. */
function isChatRow(row: Record<string, unknown>): boolean {
  const type = typeof row.type === 'string' ? row.type : ''
  if (type !== '' && type !== 'chat') return false
  const capabilities = row.capabilities as { output_modalities?: unknown; input_modalities?: unknown } | undefined
  const outputs = Array.isArray(capabilities?.output_modalities)
    ? capabilities.output_modalities.filter(value => typeof value === 'string') as string[]
    : Array.isArray(row.outputTypes)
      ? row.outputTypes.filter((value): value is string => typeof value === 'string')
      : []
  return outputs.length === 0 || outputs.includes('text')
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function finite(value: unknown, min = 0): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min ? value : undefined
}

function modalities(value: unknown): LoomyModality[] {
  const allowed: LoomyModality[] = ['text', 'image', 'audio', 'video']
  const list = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  return allowed.filter(item => list.includes(item))
}

function maxTokensOf(row: Record<string, unknown>): { maxTokens?: number } {
  const value = positive(row.max_output_tokens ?? row.maxTokens)
  return value === undefined ? {} : { maxTokens: value }
}

function normalizePricing(value: unknown): LoomyTokenPricing | undefined {
  const row = value as Record<string, unknown> | undefined
  if (row === undefined || row === null) return undefined
  const input = finite(row['input_points_per_million_tokens'])
  const output = finite(row['output_points_per_million_tokens'])
  const cached = finite(row['cached_input_points_per_million_tokens'])
  if (input === undefined || output === undefined || cached === undefined) return undefined
  return {
    input_points_per_million_tokens: input,
    output_points_per_million_tokens: output,
    cached_input_points_per_million_tokens: cached,
  }
}

/** Loomy wire spellings → the levels DSH offers. Unknown spellings are dropped, never guessed. */
const EFFORT_BY_WIRE: Readonly<Record<string, LoomyReasoningLevel | 'off'>> = {
  none: 'off',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
}

function normalizeEfforts(row: Record<string, unknown>): Pick<LoomyModel, 'reasoningEfforts' | 'defaultEffort'> {
  const wire = Array.isArray(row['reasoning_efforts'])
    ? row['reasoning_efforts'].filter((value): value is string => typeof value === 'string')
    : []
  if (wire.length === 0) return {}
  const efforts: Partial<Record<LoomyReasoningLevel | 'off', string | null>> = { minimal: null }
  for (const value of wire) {
    const level = EFFORT_BY_WIRE[value]
    if (level === undefined || level === 'off') continue
    efforts[level] = value
  }
  // `off` travels as an explicit wire value here (`none`), so a caller can ask
  // for it and the gateway understands; other providers leave it null.
  efforts.off = wire.includes('none') ? 'none' : null
  const declared = row['default_reasoning_effort']
  const defaultLevel = typeof declared === 'string' ? EFFORT_BY_WIRE[declared] : undefined
  return {
    reasoningEfforts: efforts,
    ...(defaultLevel !== undefined && defaultLevel !== 'off' ? { defaultEffort: defaultLevel } : {}),
  }
}

/** Human name: multiplier is appended the way the Loomy app's own picker does it. */
export function displayName(model: Pick<LoomyModel, 'name' | 'multiplier'>): string {
  if (model.multiplier === undefined || model.multiplier === 1) return model.name
  return `${model.name} · x${Number(model.multiplier.toFixed(2))}`
}

/**
 * Normalize one `/models` payload (or the local cache's `value` array).
 *
 * The cache stores already-projected rows (`inputTypes` / `outputTypes` /
 * `contextWindow` / `token_pricing`), while the endpoint speaks raw
 * `capabilities` / `context_length` / `max_output_tokens`. One normalizer reads
 * both, because the cache is what lets the plugin serve a catalog with no
 * network round-trip — and a second parser would drift.
 */
export function normalizeModels(payload: unknown): LoomyModel[] {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown })?.data)
      ? (payload as { data: unknown[] }).data
      : []
  const models: LoomyModel[] = []
  const seen = new Set<string>()
  for (const value of rows) {
    if (value === null || typeof value !== 'object') continue
    const row = value as Record<string, unknown>
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    if (id === '' || id.length > 256 || /\s/.test(id) || seen.has(id)) continue
    if (!isChatRow(row)) continue
    const capabilities = (row.capabilities ?? {}) as Record<string, unknown>
    const inputTypes = modalities(capabilities['input_modalities'] ?? row.inputTypes)
    const contextWindow = positive(row.context_length ?? row.contextWindow) ?? FALLBACK_CONTEXT_WINDOW
    const rowName = typeof row.name === 'string' && row.name.trim() !== '' ? row.name.trim().slice(0, 120) : id
    const multiplier = finite(row.display_multiplier, 0)
    const pricing = normalizePricing(row.token_pricing)
    models.push({
      id,
      name: rowName,
      ...(typeof row.description === 'string' && row.description.trim() !== '' ? { description: row.description.trim().slice(0, 300) } : {}),
      inputTypes: inputTypes.length === 0 ? ['text'] : inputTypes,
      contextWindow,
      ...maxTokensOf(row),
      ...normalizeEfforts(row),
      ...(multiplier === undefined || multiplier === 1 ? {} : { multiplier }),
      ...(pricing === undefined ? {} : { pricing }),
    })
    seen.add(id)
  }
  return models
}

/**
 * The catalog Loomy itself cached, used when the gateway cannot be reached.
 *
 * Read-only: this plugin never writes into Loomy's cache directory. The file is
 * plaintext JSON (only the credential beside it is sealed), so no key is needed
 * to serve a model list at startup.
 */
/** One catalog answer: chat rows for the provider, image rows for the tool. */
export interface CatalogSnapshot {
  chat: LoomyModel[]
  images: LoomyImageModel[]
}

function snapshotOf(payload: unknown): CatalogSnapshot {
  return { chat: normalizeModels(payload), images: normalizeImageModels(payload) }
}

export async function readCachedCatalog(paths: LoomyPaths = loomyPaths()): Promise<LoomyModel[]> {
  return (await readCachedSnapshot(paths)).chat
}

/** Loomy's cached directory, chat and image rows together. */
export async function readCachedSnapshot(paths: LoomyPaths = loomyPaths()): Promise<CatalogSnapshot> {
  try {
    const record = JSON.parse(await readFile(paths.catalogFile, 'utf8')) as { value?: unknown }
    return snapshotOf(record.value)
  } catch {
    return { chat: [], images: [] }
  }
}

export interface CatalogRequest {
  baseUrl: string
  session: string
  deviceId?: string
  signal?: AbortSignal
  client?: string
}

/** Request headers the Loomy desktop itself sends. */
export function loomyHeaders(credential: Pick<LoomyCredential, 'session' | 'deviceId'>, client: string): Record<string, string> {
  return {
    // Core authenticates `token`; the OpenAI-compatible routes authenticate
    // `Authorization`. Sending both is what the gateway accepts on both paths.
    token: credential.session,
    Authorization: `Bearer ${credential.session}`,
    Accept: 'application/json',
    'X-Loomy-Client': client,
    ...(credential.deviceId === undefined ? {} : { 'X-Loomy-Device-ID': credential.deviceId }),
  }
}

/** Read the directory from Loomy's gateway. */
export async function fetchCatalog(request: CatalogRequest): Promise<LoomyModel[]> {
  return (await fetchCatalogSnapshot(request)).chat
}

/** Read the gateway camera-ready directory: chat and image models in one round-trip. */
export async function fetchCatalogSnapshot(request: CatalogRequest): Promise<CatalogSnapshot> {
  const url = `${request.baseUrl.replace(/\/+$/, '')}${MODELS_PATH}`
  const response = await fetch(url, {
    method: 'GET',
    headers: loomyHeaders(request, request.client ?? 'loomy-desktop/2.0.0'),
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  })
  const text = await response.text()
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error(`Loomy 模型目录返回了非 JSON 响应（HTTP ${response.status}）`)
  }
  const body = payload as { code?: unknown; desc?: unknown }
  if (!response.ok || (typeof body.code === 'string' && body.code !== '000000')) {
    const desc = typeof body.desc === 'string' ? body.desc : `HTTP ${response.status}`
    throw new Error(`读取 Loomy 模型目录失败：${desc}`)
  }
  return snapshotOf(payload)
}
