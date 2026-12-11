import type { LoomyCredential } from './auth.ts'
import { loomyHeaders } from './catalog.ts'
import type { LoomyModality } from './catalog.ts'

/** One image model the Loomy gateway exposes. */
export interface LoomyImageModel {
  id: string
  name: string
  /** Credits one picture costs, when Loomy's cache published it. */
  pointsPerImage?: number
  /** Input modalities the model accepts (text always; image for reference-to-image). */
  inputTypes: readonly LoomyModality[]
}

export const IMAGES_PATH = '/images/generations'
/** Matches Loomy's own generated-artifact ceiling. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024

export class ImageError extends Error {
  readonly code: 'INVALID_MODEL' | 'EMPTY' | 'TOO_LARGE' | 'UPSTREAM' | 'NO_MODEL'

  constructor(code: ImageError['code'], message: string) {
    super(message)
    this.name = 'ImageError'
    this.code = code
  }
}

function isImageRow(row: Record<string, unknown>): boolean {
  if (row.type === 'image') return true
  const outputs = Array.isArray(row.outputTypes) ? row.outputTypes : []
  const capabilities = row.capabilities as { output_modalities?: unknown } | undefined
  const declared = Array.isArray(capabilities?.output_modalities) ? capabilities.output_modalities : []
  return outputs.includes('image') || declared.includes('image')
}

/**
 * Pull image models out of either catalog shape.
 *
 * The API row names image models `type: "image"`; the cached row carries
 * `outputTypes: ["image"]`. Both are read here so a catalog refresh and a
 * cold-start cache agree on which models can draw.
 */
export function normalizeImageModels(payload: unknown): LoomyImageModel[] {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown })?.data)
      ? (payload as { data: unknown[] }).data
      : []
  const models: LoomyImageModel[] = []
  const seen = new Set<string>()
  for (const value of rows) {
    if (value === null || typeof value !== 'object') continue
    const row = value as Record<string, unknown>
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    if (id === '' || seen.has(id) || !isImageRow(row)) continue
    const capabilities = (row.capabilities ?? {}) as { input_modalities?: unknown }
    const declared = Array.isArray(capabilities.input_modalities)
      ? capabilities.input_modalities
      : Array.isArray(row.inputTypes)
        ? row.inputTypes
        : []
    const modalities = declared.filter((item): item is LoomyModality => item === 'text' || item === 'image')
    const pricing = row.image_pricing as { points_per_image?: unknown } | undefined
    const points = pricing?.points_per_image
    models.push({
      id,
      name: typeof row.name === 'string' && row.name.trim() !== '' ? row.name.trim() : id,
      inputTypes: modalities.length === 0 ? ['text'] : modalities,
      ...(typeof points === 'number' && Number.isSafeInteger(points) && points >= 0 ? { pointsPerImage: points } : {}),
    })
    seen.add(id)
  }
  return models
}

export interface GenerateImageInput {
  model: string
  prompt: string
  /** Loomy's gateway sizes images itself; only pass a size when the caller insists. */
  size?: string
}

export interface GeneratedImage {
  bytes: Buffer
  mimeType: string
  /** Points the gateway reported, when it reports any. */
  points?: number
}

function decodeBase64(value: unknown): Buffer {
  if (typeof value !== 'string' || value === '' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new ImageError('UPSTREAM', 'Loomy 图片服务返回了无效的 base64 图片')
  }
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length === 0) throw new ImageError('EMPTY', 'Loomy 图片服务返回了空图片')
  if (bytes.length > MAX_IMAGE_BYTES) throw new ImageError('TOO_LARGE', 'Loomy 返回的图片超过 20 MB 上限')
  return bytes
}

/**
 * Generate one image with the official Loomy image route.
 *
 * The request mirrors the desktop app's own `official-images` call: JSON (not
 * multipart) on `/images/generations`, an `X-Loomy-Request-Purpose:
 * image_generate` header, and the model's catalog id. The gateway may answer
 * with inline `b64_json` or with a signed `url`; both are accepted, and a URL is
 * fetched **without** credentials — it is a CDN object, and sending the session
 * to another origin would leak it.
 */
export async function generateImage(
  credential: LoomyCredential,
  input: GenerateImageInput,
  options: { fetchImpl?: typeof fetch, signal?: AbortSignal, client?: string } = {},
): Promise<GeneratedImage> {
  const fetcher = options.fetchImpl ?? fetch
  const body: Record<string, unknown> = { model: input.model, prompt: input.prompt, n: 1 }
  if (input.size !== undefined) body['size'] = input.size
  let response: Response
  try {
    response = await fetcher(`${credential.baseUrl.replace(/\/+$/, '')}${IMAGES_PATH}`, {
      method: 'POST',
      headers: {
        ...loomyHeaders(credential, options.client ?? 'loomy-desktop/2.0.0'),
        'Content-Type': 'application/json',
        'X-Loomy-Request-Purpose': 'image_generate',
      },
      body: JSON.stringify(body),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  } catch (error) {
    throw new ImageError('UPSTREAM', `连不上 Loomy 图片服务：${error instanceof Error ? error.message : String(error)}`)
  }
  const text = await response.text()
  if (!response.ok) {
    throw new ImageError('UPSTREAM', `Loomy 图片服务返回 HTTP ${response.status}${text === '' ? '' : `：${text.slice(0, 200)}`}`)
  }
  let payload: {
    data?: Array<{ b64_json?: unknown, url?: unknown }>
    usage?: { points?: unknown }
  }
  try {
    payload = JSON.parse(text) as typeof payload
  } catch {
    throw new ImageError('UPSTREAM', 'Loomy 图片服务返回了非 JSON 响应')
  }
  const item = payload.data?.[0]
  if (item === undefined) throw new ImageError('EMPTY', 'Loomy 图片服务没有返回图片')
  const points = typeof payload.usage?.points === 'number' && Number.isFinite(payload.usage.points) ? payload.usage.points : undefined
  if (typeof item.b64_json === 'string') {
    // Inline bytes: the mime is not stated, and every official renderer has
    // produced PNG or JPEG; sniff instead of guessing.
    const bytes = decodeBase64(item.b64_json)
    return { bytes, mimeType: sniffImageMime(bytes), ...(points === undefined ? {} : { points }) }
  }
  if (typeof item.url === 'string') {
    let url: URL
    try {
      url = new URL(item.url)
    } catch {
      throw new ImageError('UPSTREAM', 'Loomy 图片服务返回了无效的下载地址')
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
      throw new ImageError('UPSTREAM', 'Loomy 图片下载地址必须是不含凭据的 HTTPS 地址')
    }
    const download = await fetcher(url, { ...(options.signal === undefined ? {} : { signal: options.signal }), redirect: 'error' })
    if (!download.ok) throw new ImageError('UPSTREAM', `图片下载失败（HTTP ${download.status}）`)
    const bytes = Buffer.from(await download.arrayBuffer())
    if (bytes.length === 0) throw new ImageError('EMPTY', 'Loomy 图片下载结果为空')
    if (bytes.length > MAX_IMAGE_BYTES) throw new ImageError('TOO_LARGE', 'Loomy 返回的图片超过 20 MB 上限')
    return { bytes, mimeType: download.headers.get('content-type') ?? sniffImageMime(bytes), ...(points === undefined ? {} : { points }) }
  }
  throw new ImageError('UPSTREAM', 'Loomy 图片服务没有返回 b64_json 或 url')
}

/** Magic-byte sniffing: never trust a missing content type for a file extension. */
export function sniffImageMime(bytes: Buffer): string {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  if (bytes.length > 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return 'image/png'
}
