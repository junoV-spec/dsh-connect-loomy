import { describe, expect, it } from 'vitest'
import { generateImage, ImageError, normalizeImageModels, sniffImageMime } from '../src/image.js'
import { imageFileName, sessionCwdOf } from '../src/image-tool.js'
import type { LoomyCredential } from '../src/auth.js'

const credential: LoomyCredential = {
  userId: 'u-1',
  session: 'session-token',
  baseUrl: 'https://loomyad.xunfei.cn/api/v1',
  serviceUrl: 'https://loomy.xunfei.cn',
  expiresAt: Date.now() + 3_600_000,
  source: 'local-cache',
}

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])

describe('normalizeImageModels', () => {
  it('reads API rows and keeps the published price out of the API shape', () => {
    const rows = {
      data: [
        { id: 'doubao-seedream-5.5', name: 'Seedream 5.5', type: 'image', capabilities: { output_modalities: ['image'], input_modalities: ['text', 'image'] } },
        { id: 'spark-x2.6', name: 'Spark', type: 'chat', capabilities: { output_modalities: ['text'] } },
      ],
    }
    const models = normalizeImageModels(rows)
    expect(models.map(model => model.id)).toEqual(['doubao-seedream-5.5'])
    expect(models[0]?.inputTypes).toEqual(['text', 'image'])
  })

  it('reads the cached shape, including per-image points', () => {
    const cached = { value: [
      { id: 'seedream-lite', name: 'Lite', outputTypes: ['image'], image_pricing: { points_per_image: 150 } },
      { id: 'chat', name: 'Chat', outputTypes: ['text'] },
    ] }
    const models = normalizeImageModels(cached.value)
    expect(models).toEqual([{ id: 'seedream-lite', name: 'Lite', inputTypes: ['text'], pointsPerImage: 150 }])
  })
})

describe('generateImage', () => {
  it('sends the official image request shape and decodes inline bytes', async () => {
    const calls: Array<{ url: string, init: RequestInit }> = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }], usage: { points: 150 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as unknown as typeof fetch
    const image = await generateImage(credential, { model: 'seedream-lite', prompt: '一只猫' }, { fetchImpl })
    expect(image.points).toBe(150)
    expect(image.mimeType).toBe('image/png')
    expect(calls[0]?.url).toBe('https://loomyad.xunfei.cn/api/v1/images/generations')
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer session-token')
    expect(headers['X-Loomy-Request-Purpose']).toBe('image_generate')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ model: 'seedream-lite', prompt: '一只猫', n: 1 })
  })

  it('downloads a URL without sending the session anywhere else', async () => {
    const seen: string[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seen.push(String(url))
      if (String(url).includes('/images/generations')) {
        return new Response(JSON.stringify({ data: [{ url: 'https://cdn.example.com/a.png' }] }), { status: 200 })
      }
      expect(init?.headers).toBeUndefined()
      return new Response(new Uint8Array(png), { status: 200, headers: { 'Content-Type': 'image/png' } })
    }) as unknown as typeof fetch
    const image = await generateImage(credential, { model: 'm', prompt: 'p' }, { fetchImpl })
    expect(image.bytes.length).toBe(png.length)
    expect(seen[1]).toBe('https://cdn.example.com/a.png')
  })

  it('refuses a non-HTTPS or credential-bearing download URL', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ data: [{ url: 'http://cdn.example.com/a.png' }] }), { status: 200 })) as unknown as typeof fetch
    await expect(generateImage(credential, { model: 'm', prompt: 'p' }, { fetchImpl })).rejects.toThrow(ImageError)
  })

  it('does not pretend a rejection is an empty picture', async () => {
    const fetchImpl = (async () => new Response('quota exceeded', { status: 402 })) as unknown as typeof fetch
    await expect(generateImage(credential, { model: 'm', prompt: 'p' }, { fetchImpl })).rejects.toThrow(/HTTP 402/)
  })
})

describe('image tool helpers', () => {
  it('sniffs a missing content type from the bytes', () => {
    expect(sniffImageMime(png)).toBe('image/png')
    expect(sniffImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
  })

  it('names files sortable and unique', () => {
    const name = imageFileName('image/jpeg', new Date(2026, 11, 11, 12, 0, 0).getTime())
    expect(name).toMatch(/^loomy-20261211-120000-[0-9a-f]{6}\.jpg$/)
  })

  it('reads the session cwd without host types', () => {
    expect(sessionCwdOf({ agent: { session: { workingDirectory: 'D:/work' } } })).toBe('D:/work')
    expect(sessionCwdOf({ cwd: '  ' })).toBeUndefined()
    expect(sessionCwdOf(null)).toBeUndefined()
  })
})
