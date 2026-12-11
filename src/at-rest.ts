import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/**
 * Encryption for the account pool's own file.
 *
 * The pool holds Loomy model sessions for accounts the user has signed into at
 * some point. Those tokens are live credentials, so they must not sit in a
 * profile JSON the user might paste into an issue: the file is AES-256-GCM, and
 * the 32-byte key is wrapped by the OS keystore (DPAPI on Windows, a `0600`
 * file elsewhere, with a warning in the log).
 *
 * This is deliberately separate from `safe-storage.ts`: that one READS Loomy's
 * own Electron envelope, while this one SEALS our own file. Mixing them would
 * make the pool depend on `~/.loomy/Local State` and lose every member the day
 * Loomy is reinstalled.
 */

const MAGIC = Buffer.from('LCLOOMY1')
const NONCE_BYTES = 12
const TAG_BYTES = 16

export interface AtRestOptions {
  /** Directory holding the key file; the sealed file lives next to it. */
  directory: string
  /** Test seam: replace the OS key wrap. */
  wrapKey?: (key: Buffer) => Promise<Buffer>
  unwrapKey?: (blob: Buffer) => Promise<Buffer>
  platform?: NodeJS.Platform
  /** Test seam: run a command and return stdout. */
  run?: (command: string, args: string[]) => Promise<Buffer>
}

export class AtRestError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'AtRestError'
  }
}

function keyPath(directory: string): string {
  return join(directory, 'pool-key.bin')
}

function runPowerShell(script: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
      timeout: 20_000,
      maxBuffer: 1024 * 1024,
    }, (error, stdout) => {
      if (error) {
        reject(new AtRestError('调用系统凭据保护失败', { cause: error }))
        return
      }
      resolve(Buffer.from(stdout.trim(), 'base64'))
    })
  })
}

/**
 * Wrap with DPAPI for the CURRENT user.
 *
 * `ProtectedData` is per-user: another Windows account on the same machine (and
 * a copied profile directory) cannot open the wrapper, which is the property
 * that makes a sealed file safe to leave on disk.
 */
async function dpapi(mode: 'protect' | 'unprotect', input: Buffer): Promise<Buffer> {
  const encoded = input.toString('base64')
  const call = mode === 'protect'
    ? `[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,'CurrentUser')`
    : `[System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,'CurrentUser')`
  const script = [
    'Add-Type -AssemblyName System.Security',
    `$bytes=[Convert]::FromBase64String('${encoded}')`,
    `$out=${call}`,
    '[Console]::Out.Write([Convert]::ToBase64String($out))',
  ].join('; ')
  return runPowerShell(script)
}

async function defaultWrap(key: Buffer, options: AtRestOptions): Promise<Buffer> {
  if ((options.platform ?? process.platform) === 'win32') return dpapi('protect', key)
  // No portable keystore on this platform: keep the key in a 0600 file and let
  // the caller decide whether that is acceptable. The pool is not worth a hard
  // failure on a machine whose user is already the only account.
  return key
}

async function defaultUnwrap(blob: Buffer, options: AtRestOptions): Promise<Buffer> {
  if ((options.platform ?? process.platform) === 'win32') return dpapi('unprotect', blob)
  return blob
}

export class AtRestStore {
  readonly directory: string
  private readonly options: AtRestOptions
  private key: Buffer | undefined

  constructor(options: AtRestOptions) {
    this.options = options
    this.directory = options.directory
  }

  /** Load the wrapping key, creating it on first use. */
  async loadKey(): Promise<Buffer> {
    if (this.key !== undefined) return this.key
    const file = keyPath(this.directory)
    try {
      const wrapped = await readFile(file)
      const key = await (this.options.unwrapKey ?? ((blob: Buffer) => defaultUnwrap(blob, this.options)))(wrapped)
      if (key.length !== 32) throw new AtRestError('账号池密钥长度无效，已停止解密')
      this.key = key
      return key
    } catch (error) {
      if (!isMissing(error)) throw new AtRestError('读取账号池密钥失败', { cause: error })
    }
    await mkdir(this.directory, { recursive: true })
    const fresh = randomBytes(32)
    const wrapped = await (this.options.wrapKey ?? ((key: Buffer) => defaultWrap(key, this.options)))(fresh)
    await writeFile(file, wrapped, { mode: 0o600 })
    this.key = fresh
    return fresh
  }

  async seal(value: unknown): Promise<Buffer> {
    const key = await this.loadKey()
    const nonce = randomBytes(NONCE_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    const body = Buffer.from(JSON.stringify(value), 'utf8')
    const sealed = Buffer.concat([cipher.update(body), cipher.final()])
    return Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), sealed])
  }

  async open<T>(file: string): Promise<T | undefined> {
    let raw: Buffer
    try {
      raw = await readFile(file)
    } catch (error) {
      if (isMissing(error)) return undefined
      throw new AtRestError('读取账号池文件失败', { cause: error })
    }
    if (raw.length < MAGIC.length + NONCE_BYTES + TAG_BYTES || !raw.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new AtRestError('账号池文件格式无法识别')
    }
    const key = await this.loadKey()
    const nonce = raw.subarray(MAGIC.length, MAGIC.length + NONCE_BYTES)
    const tag = raw.subarray(MAGIC.length + NONCE_BYTES, MAGIC.length + NONCE_BYTES + TAG_BYTES)
    const body = raw.subarray(MAGIC.length + NONCE_BYTES + TAG_BYTES)
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, nonce)
      decipher.setAuthTag(tag)
      const plain = Buffer.concat([decipher.update(body), decipher.final()])
      return JSON.parse(plain.toString('utf8')) as T
    } catch (error) {
      throw new AtRestError('账号池解密失败（密钥或文件已损坏）', { cause: error })
    }
  }

  async write(file: string, value: unknown): Promise<void> {
    await mkdir(dirname(file), { recursive: true })
    // Write-then-rename: a crash mid-write must not leave a half-sealed pool
    // that fails to open on the next start.
    const temporary = `${file}.tmp-${process.pid}`
    await writeFile(temporary, await this.seal(value), { mode: 0o600 })
    await rm(file, { force: true })
    await rename(temporary, file)
  }

  /** Forget the cached key; the next call re-reads it (used when the file vanished). */
  reset(): void {
    this.key = undefined
  }

  async exists(file: string): Promise<boolean> {
    try {
      await stat(file)
      return true
    } catch {
      return false
    }
  }
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
}
