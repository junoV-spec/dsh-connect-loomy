import { describe, expect, it } from 'vitest'
import { createCipheriv, randomBytes } from 'node:crypto'
import { decryptSafeStoragePayload, readEncryptedStorageKey, SafeStorageError } from '../src/safe-storage.js'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function seal(plaintext: string, key: Buffer): Buffer {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return Buffer.concat([Buffer.from('v10', 'latin1'), nonce, body])
}

describe('decryptSafeStoragePayload', () => {
  it('reads a v10 AES-256-GCM envelope', () => {
    const key = randomBytes(32)
    const payload = seal(JSON.stringify({ value: { session: 'abc' } }), key)
    expect(decryptSafeStoragePayload(payload, key)).toBe('{"value":{"session":"abc"}}')
  })

  it('rejects a wrong key with a readable error, not a stack trace', () => {
    const payload = seal('secret', randomBytes(32))
    expect(() => decryptSafeStoragePayload(payload, randomBytes(32))).toThrow(SafeStorageError)
  })

  it('refuses an unknown envelope version', () => {
    expect(() => decryptSafeStoragePayload(Buffer.concat([Buffer.from('v20'), randomBytes(64)]), randomBytes(32))).toThrow(/未知的加密版本/)
  })
})

describe('readEncryptedStorageKey', () => {
  it('strips the DPAPI tag before returning the blob', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loomy-store-'))
    const file = join(dir, 'Local State')
    const wrapped = Buffer.concat([Buffer.from('DPAPI', 'latin1'), Buffer.from('blob-bytes')])
    await writeFile(file, JSON.stringify({ os_crypt: { encrypted_key: wrapped.toString('base64') } }), 'utf8')
    expect((await readEncryptedStorageKey(file)).toString('utf8')).toBe('blob-bytes')
  })

  it('explains a missing key instead of throwing ENOENT', async () => {
    await expect(readEncryptedStorageKey('Z:/nope/Local State')).rejects.toThrow(SafeStorageError)
  })
})
