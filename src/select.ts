import type { LoomyModel } from './catalog.ts'

/**
 * Apply the user's saved model selection.
 *
 * An empty selection means "serve the whole directory", not "serve nothing" —
 * a plugin that has never been configured still has to expose models, and the
 * alternative (empty picker until the user saves) is the failure mode this
 * rule exists to avoid.
 */
export function selectModels(models: readonly LoomyModel[], enabled: readonly string[]): readonly LoomyModel[] {
  if (enabled.length === 0) return models
  const wanted = new Set(enabled)
  return models.filter(model => wanted.has(model.id))
}
