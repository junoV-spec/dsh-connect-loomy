import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Where Loomy keeps its own state.
 *
 * Loomy is an Electron app that pins `userData` to `~/.loomy` on every
 * platform (`C:\Users\<name>\.loomy` on Windows), so the install directory is
 * never the source of truth: the credential cache lives next to the window
 * caches, not next to `Loomy.exe`.
 */
export interface LoomyPaths {
  /** The `~/.loomy` root this plugin reads. */
  home: string
  /** Chromium `Local State`; carries the DPAPI-wrapped AES key for `session.enc`. */
  localState: string
  /** The encrypted official-model credential (`OfficialModelCache` key `credential`). */
  sessionFile: string
  /** The plaintext official model catalog written by the same cache. */
  catalogFile: string
  /** The install-level desktop device id, when Loomy has generated one. */
  deviceIdFile: string
}

/** `LOOMY_HOME` overrides the root — for a non-default install and for tests. */
export function loomyHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.LOOMY_HOME?.trim()
  return override !== undefined && override !== '' ? override : join(homedir(), '.loomy')
}

export function loomyPaths(home = loomyHome()): LoomyPaths {
  const models = join(home, 'cache', 'official-models')
  return {
    home,
    localState: join(home, 'Local State'),
    sessionFile: join(models, 'session.enc'),
    catalogFile: join(models, 'models.json'),
    deviceIdFile: join(home, 'device-id'),
  }
}

/** DSH's own home; `DSH_HOME` is the documented override. */
export function dshHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.DSH_HOME?.trim()
  return override !== undefined && override !== '' ? override : join(homedir(), '.dsh')
}
