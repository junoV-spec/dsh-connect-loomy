import { spawn } from 'node:child_process'
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { readFile } from 'node:fs/promises'

/**
 * Read one value Loomy sealed with Electron `safeStorage`.
 *
 * Loomy stores the official-model credential as `safeStorage.encryptString(...)`
 * (`OfficialModelCache`, key `credential`). That is Electron's own envelope, not
 * Loomy's: on Windows the AES key itself is DPAPI-encrypted and parked in the
 * app's `Local State` under `os_crypt.encrypted_key`; on macOS the key is
 * derived from a Keychain password. Reading it is the whole point of a
 * connector plugin — the alternative would be asking the user to paste a token
 * every day — but it must be done exactly, because a wrong key fails with an
 * authentication tag error rather than a readable one.
 *
 * `v10` / `v11` prefix, 12-byte nonce, AES-256-GCM with no AAD: that is
 * Chromium's `OSCrypt` layout, which Electron reuses.
 */
export class SafeStorageError extends Error {
  readonly code: 'unsupported-platform' | 'key-unavailable' | 'decrypt-failed'

  constructor(code: SafeStorageError['code'], message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'SafeStorageError'
    this.code = code
  }
}

/** A DPAPI unprotection seam, so tests never touch the real key store. */
export interface DpapiUnprotect {
  (ciphertext: Buffer): Promise<Buffer>
}

const KEY_CACHE = new Map<string, Buffer>()

/**
 * Decrypt a `v10`/`v11` Electron `safeStorage` payload.
 *
 * @param payload - the sealed bytes, as written by `safeStorage.encryptString`.
 * @param key - the 16-byte (macOS) or 32-byte (Windows) AES key.
 */
export function decryptSafeStoragePayload(payload: Buffer, key: Buffer): string {
  if (payload.length < 3 + 12 + 16) throw new SafeStorageError('decrypt-failed', 'Loomy 凭证文件过短，无法解密')
  const version = payload.subarray(0, 3).toString('latin1')
  if (version !== 'v10' && version !== 'v11') {
    throw new SafeStorageError('decrypt-failed', `Loomy 凭证使用了未知的加密版本 ${JSON.stringify(version)}`)
  }
  const nonce = payload.subarray(3, 15)
  const body = payload.subarray(15)
  const algorithm = key.length === 16 ? 'aes-128-cbc' : 'aes-256-gcm'
  try {
    if (algorithm === 'aes-128-cbc') {
      // Electron on macOS keeps Chromium's CBC scheme and a fixed IV of spaces.
      const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20))
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
    }
    const decipher = createDecipheriv('aes-256-gcm', key, nonce)
    decipher.setAuthTag(body.subarray(body.length - 16))
    return Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]).toString('utf8')
  } catch (error) {
    throw new SafeStorageError('decrypt-failed', 'Loomy 凭证解密失败（系统安全存储可能已更换用户或权限）', { cause: error })
  }
}

/** Read `os_crypt.encrypted_key` out of the app's Chromium `Local State`. */
export async function readEncryptedStorageKey(localStatePath: string): Promise<Buffer> {
  let document: unknown
  try {
    document = JSON.parse(await readFile(localStatePath, 'utf8'))
  } catch (error) {
    throw new SafeStorageError('key-unavailable', `读不到 Loomy 的 Local State：${localStatePath}`, { cause: error })
  }
  const encoded = (document as { os_crypt?: { encrypted_key?: unknown } }).os_crypt?.encrypted_key
  if (typeof encoded !== 'string' || encoded === '') {
    throw new SafeStorageError('key-unavailable', 'Loomy 的 Local State 里没有 os_crypt.encrypted_key')
  }
  const blob = Buffer.from(encoded, 'base64')
  // The first five bytes are the literal ASCII tag "DPAPI"; what follows is the
  // DPAPI blob itself.
  return blob.subarray(0, 5).toString('latin1') === 'DPAPI' ? blob.subarray(5) : blob
}

/**
 * Unprotect a DPAPI blob for the current Windows user.
 *
 * Implemented through PowerShell rather than a native addon: `ProtectedData`
 * ships with .NET Framework on every supported Windows, while a native binding
 * would add a compile step (and a prebuild for every Node ABI) to a plugin that
 * must stay installable from npm alone. The blob is short and the call is made
 * at most once per process, so the spawn cost is bounded and paid off the
 * request path.
 */
export function unprotectWithDpapi(ciphertext: Buffer): Promise<Buffer> {
  if (process.platform !== 'win32') {
    return Promise.reject(new SafeStorageError('unsupported-platform', 'DPAPI 只在 Windows 上可用'))
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    `$blob = [Convert]::FromBase64String('${ciphertext.toString('base64')}')`,
    "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'CurrentUser')",
    '[Convert]::ToBase64String($plain)',
  ].join('\n')
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
    child.on('error', error => reject(new SafeStorageError('key-unavailable', '无法启动 PowerShell 读取 Windows 安全存储', { cause: error })))
    child.on('close', code => {
      const text = Buffer.concat(out).toString('utf8').trim()
      if (code !== 0 || text === '') {
        reject(new SafeStorageError('key-unavailable', `Windows 安全存储读取失败${Buffer.concat(err).toString('utf8').trim().slice(0, 200) ? `：${Buffer.concat(err).toString('utf8').trim().slice(0, 200)}` : ''}`))
        return
      }
      try {
        resolve(Buffer.from(text, 'base64'))
      } catch (error) {
        reject(new SafeStorageError('key-unavailable', 'Windows 安全存储返回了无法解码的密钥', { cause: error }))
      }
    })
  })
}

/** Read the macOS Keychain password Electron uses for `safeStorage`. */
async function macKeychainPassword(service: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('security', ['find-generic-password', '-s', service, '-w'], { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.on('error', error => reject(new SafeStorageError('key-unavailable', '无法读取 macOS 钥匙串', { cause: error })))
    child.on('close', code => {
      const value = Buffer.concat(out).toString('utf8').trim()
      if (code !== 0 || value === '') reject(new SafeStorageError('key-unavailable', `钥匙串里没有 Loomy Safe Storage（${service}）`))
      else resolve(value)
    })
  })
}

export interface StorageKeyOptions {
  localStatePath: string
  /** Electron app name, used for the macOS Keychain service entry. */
  keychainService?: string
  platform?: NodeJS.Platform
  unprotect?: DpapiUnprotect
}

/** Resolve (and memoize) the AES key behind `safeStorage` for one Local State. */
export async function resolveStorageKey(options: StorageKeyOptions): Promise<Buffer> {
  const cached = KEY_CACHE.get(options.localStatePath)
  if (cached !== undefined) return cached
  const platform = options.platform ?? process.platform
  let key: Buffer
  if (platform === 'win32') {
    const wrapped = await readEncryptedStorageKey(options.localStatePath)
    key = await (options.unprotect ?? unprotectWithDpapi)(wrapped)
    if (key.length !== 32) throw new SafeStorageError('key-unavailable', `DPAPI 返回的密钥长度异常（${key.length} 字节）`)
  } else if (platform === 'darwin') {
    const password = await macKeychainPassword(options.keychainService ?? 'Loomy Safe Storage')
    key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')
  } else {
    throw new SafeStorageError('unsupported-platform', '当前平台的 Electron 安全存储不支持跨进程读取；请改用「手动会话令牌」')
  }
  KEY_CACHE.set(options.localStatePath, key)
  return key
}

/** Forget a memoized key (tests, and an explicit "重新读取" press). */
export function forgetStorageKeys(): void {
  KEY_CACHE.clear()
}

/** A stable fingerprint of the storage key, for diagnostics only. */
export function keyFingerprint(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 12)
}
