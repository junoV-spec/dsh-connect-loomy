import { describe, expect, it } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

import { AtRestStore, AtRestError } from '../src/at-rest.js'

async function scratch(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'loomy-at-rest-'))
}

/** Bypass DPAPI: the wrap/unwrap contract is what the store depends on. */
function plainStore(directory: string): AtRestStore {
  return new AtRestStore({
    directory,
    wrapKey: async key => key,
    unwrapKey: async blob => blob,
    platform: 'linux',
  })
}

describe('AtRestStore', () => {
  it('round-trips a value and keeps the plaintext off disk', async () => {
    const directory = await scratch()
    const store = plainStore(directory)
    const file = join(directory, 'accounts.bin')
    await store.write(file, { hello: 'world', nested: [1, 2, 3] })
    const raw = await readFile(file)
    expect(raw.subarray(0, 8).toString('utf8')).toBe('LCLOOMY1')
    expect(raw.toString('utf8')).not.toContain('hello')
    const opened = await plainStore(directory).open<{ hello: string, nested: number[] }>(file)
    expect(opened).toEqual({ hello: 'world', nested: [1, 2, 3] })
  })

  it('creates its key on first write and reuses the same key afterwards', async () => {
    const directory = await scratch()
    const store = plainStore(directory)
    const file = join(directory, 'accounts.bin')
    await store.write(file, { a: 1 })
    const key = await readFile(join(directory, 'pool-key.bin'))
    expect(key.length).toBe(32)
    // A brand-new instance must open what the first one wrote.
    const reopened = plainStore(directory)
    expect(await reopened.open(file)).toEqual({ a: 1 })
    await reopened.write(file, { a: 2 })
    expect(await plainStore(directory).open(file)).toEqual({ a: 2 })
  })

  it('reports an unrecognizable file instead of guessing', async () => {
    const directory = await scratch()
    const store = plainStore(directory)
    const file = join(directory, 'accounts.bin')
    await store.write(file, { a: 1 })
    const { writeFile } = await import('node:fs/promises')
    await writeFile(file, 'not sealed at all')
    await expect(plainStore(directory).open(file)).rejects.toBeInstanceOf(AtRestError)
  })

  it('fails closed when the file was sealed with a different key', async () => {
    const directory = await scratch()
    const file = join(directory, 'accounts.bin')
    await plainStore(directory).write(file, { a: 1 })
    // Replace the key with another 32-byte value: the GCM tag must reject it.
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(directory, 'pool-key.bin'), randomBytes(32))
    await expect(plainStore(directory).open(file)).rejects.toThrow(/解密失败/)
  })
})
