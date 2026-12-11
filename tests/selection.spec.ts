import { describe, expect, it } from 'vitest'
import { selectModels } from '../src/select.js'

describe('selectModels', () => {
  const models = [
    { id: 'a', name: 'A', inputTypes: ['text' as const], contextWindow: 1000 },
    { id: 'b', name: 'B', inputTypes: ['text' as const], contextWindow: 1000 },
  ]

  it('serves the whole directory when no selection is saved', () => {
    expect(selectModels(models, [])).toHaveLength(2)
  })

  it('serves only the saved selection', () => {
    expect(selectModels(models, ['b']).map(model => model.id)).toEqual(['b'])
  })
})

