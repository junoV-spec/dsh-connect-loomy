import { describe, expect, it } from 'vitest'
import { displayName, normalizeModels, FALLBACK_CONTEXT_WINDOW } from '../src/catalog.ts'

const apiPayload = {
  code: '000000',
  data: [
    {
      id: 'spark-x2.6',
      name: 'Spark X2.6',
      type: 'chat',
      protocol: 'openai_chat',
      context_length: 1_048_576,
      max_output_tokens: 131_072,
      display_multiplier: 1,
      reasoning_efforts: ['none', 'low', 'medium', 'high', 'xhigh'],
      default_reasoning_effort: 'low',
      capabilities: { input_modalities: ['text'], output_modalities: ['text'], reasoning: true },
    },
    {
      id: 'vision-flash',
      name: 'Vision Flash',
      type: 'chat',
      context_length: 200_000,
      display_multiplier: 0.8,
      token_pricing: {
        input_points_per_million_tokens: 200,
        output_points_per_million_tokens: 700,
        cached_input_points_per_million_tokens: 75,
        rounding: 'ceil_per_request',
      },
      capabilities: { input_modalities: ['text', 'image', 'video'], output_modalities: ['text'] },
    },
    {
      id: 'draw-1',
      name: 'Draw 1',
      type: 'image',
      capabilities: { input_modalities: ['text'], output_modalities: ['image'] },
    },
    { id: 'bad id', name: 'Bad' },
    { name: 'No id' },
  ],
}

describe('normalizeModels', () => {
  it('keeps chat models only and drops malformed ids', () => {
    const models = normalizeModels(apiPayload)
    expect(models.map(model => model.id)).toEqual(['spark-x2.6', 'vision-flash'])
  })

  it('maps capabilities, limits, pricing and multiplier', () => {
    const [spark, vision] = normalizeModels(apiPayload)
    expect(spark?.contextWindow).toBe(1_048_576)
    expect(spark?.maxTokens).toBe(131_072)
    expect(spark?.inputTypes).toEqual(['text'])
    expect(vision?.inputTypes).toEqual(['text', 'image', 'video'])
    expect(vision?.multiplier).toBe(0.8)
    expect(vision?.pricing?.output_points_per_million_tokens).toBe(700)
  })

  it('maps Loomy wire efforts onto DSH levels, including an explicit off', () => {
    const [spark] = normalizeModels(apiPayload)
    expect(spark?.reasoningEfforts).toEqual({
      minimal: null,
      low: 'low',
      medium: 'medium',
      high: 'high',
      xhigh: 'xhigh',
      off: 'none',
    })
    expect(spark?.defaultEffort).toBe('low')
  })

  it('leaves reasoning absent for a model that declares none', () => {
    const [, vision] = normalizeModels(apiPayload)
    expect(vision?.reasoningEfforts).toBeUndefined()
    expect(vision?.defaultEffort).toBeUndefined()
  })

  it('honours the cached catalog shape (inputTypes / outputTypes / contextWindow)', () => {
    const cached = {
      value: [
        { id: 'Hy4-Flash', name: 'Hy4 Flash', inputTypes: ['text', 'image'], outputTypes: ['text'], contextWindow: 1_000_000 },
        { id: 'Hy-Image-3.5', name: 'Hy Image', inputTypes: ['text'], outputTypes: ['image'] },
      ],
    }
    const models = normalizeModels(cached.value)
    expect(models.map(model => model.id)).toEqual(['Hy4-Flash'])
    expect(models[0]?.contextWindow).toBe(1_000_000)
  })

  it('sizes a row the directory forgot, so DSH never rejects the route', () => {
    const [model] = normalizeModels([{ id: 'seedance', name: 'Seedance', type: 'chat' }])
    expect(model?.contextWindow).toBe(FALLBACK_CONTEXT_WINDOW)
  })

  it('appends the multiplier only when it is not 1', () => {
    expect(displayName({ name: 'Spark', multiplier: 1 })).toBe('Spark')
    expect(displayName({ name: 'Spark', multiplier: 0.5 })).toBe('Spark · x0.5')
    expect(displayName({ name: 'Spark' })).toBe('Spark')
  })

  it('accepts an empty or broken payload without inventing rows', () => {
    expect(normalizeModels(undefined)).toEqual([])
    expect(normalizeModels({ code: '100002', data: {} })).toEqual([])
  })
})
