import { LOOMY_CARD_CSS } from './styles.ts'

/**
 * Inject the card's stylesheet once.
 *
 * DSH composes several plugins into one settings page and gives a plugin no
 * stylesheet slot: a `<style>` element is the mechanism `dsh-connect-trae` and
 * `dsh-connect-workbuddy` both use, and the id makes a second mount (the card is
 * rendered in both the plugin page and the side panel) a no-op instead of a
 * duplicate rule set.
 *
 * Guarded for a non-browser evaluation context so the module can be imported by
 * a Node test without a DOM.
 */
const STYLE_ID = 'dsh-connect-loomy-card-styles'

export function ensureLoomyStyles(): void {
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_ID) !== null) return
  const element = document.createElement('style')
  element.id = STYLE_ID
  element.textContent = LOOMY_CARD_CSS
  document.head.appendChild(element)
}
