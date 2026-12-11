/**
 * Browser half: the Loomy settings page.
 *
 * Only the two services this DSH line provides unconditionally are declared —
 * `slots` and (optionally) `locale`. The page reads its data from the Host's own
 * loopback route, so the browser never handles a credential and the card
 * degrades to an error line rather than taking the whole plugin down when the
 * slot API shifts between DSH lines.
 *
 * Registration is wrapped in try/catch on purpose: a provider that works but a
 * missing settings page is a degraded install; an exception thrown into the
 * loader is a broken one.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LoomyCard } from './LoomyCard.tsx'
import { COPY } from './copy.ts'

export const name = 'dsh-connect-loomy-client'
export const inject = ['slots']

/** The page's id — the same string the nav row and `openSection(id)` address. */
export const LOOMY_SETTINGS_ID = 'dsh-connect-loomy'

interface SlotRegistry {
  register(options: {
    name: string
    id: string
    order: number
    label: () => string
    locale?: string
    inject?: () => Record<string, unknown>
  }, component: unknown): () => void
}

interface SlotService {
  inject(slot: never, callback: () => (() => void) | void): () => void
}

/**
 * Register one slot entry, tolerating a host that does not declare the slot.
 *
 * `slots.inject()` is itself the capability probe: it runs the callback now when
 * the slot exists and subscribes otherwise, and does nothing at all on a host
 * that never declares it. No `typeof` guard is needed — a guard is how a page
 * silently never registers.
 */
function registerSlotEntry(ctx: ClientContext, slot: string, run: () => (() => void) | void): void {
  try {
    const slots = (ctx as unknown as { slots: SlotService }).slots
    slots.inject(slot as never, () => run())
  } catch (error) {
    console.error(`[dsh-connect-loomy] ${slot} 注册失败（其它功能不受影响）：`, error)
  }
}

export function apply(ctx: ClientContext): void {
  registerSlotEntry(ctx, 'settings.section', () => {
    const registry = (ctx as unknown as { slots: SlotRegistry }).slots
    const disposers: Array<() => void> = []
    try {
      disposers.push(registry.register({
        name: 'settings.section',
        id: LOOMY_SETTINGS_ID,
        order: 31,
        label: () => COPY.title,
      }, LoomyCard))
    } catch (error) {
      for (const dispose of disposers) {
        try { dispose() } catch { /* already released */ }
      }
      throw error
    }
    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* already released */ }
      }
    }
  })
}
