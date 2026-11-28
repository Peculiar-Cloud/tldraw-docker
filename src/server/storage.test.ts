import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isOriginAllowed, parsePositiveInteger, parseTrustedOrigins } from './config.js'
import { readJsonFile, safeStorageName, writeLimitedStream } from './storage.js'

describe('configuration parsing', () => {
  it('parses trusted origins', () => {
    expect(parseTrustedOrigins('https://a.example, http://localhost:5858')).toEqual([
      'https://a.example',
      'http://localhost:5858',
    ])
  })

  it('falls back for invalid positive integers', () => {
    expect(parsePositiveInteger('0', 10)).toBe(10)
    expect(parsePositiveInteger('abc', 10)).toBe(10)
    expect(parsePositiveInteger('12', 10)).toBe(12)
  })

  it('allows wildcard origins', () => {
    expect(isOriginAllowed('https://draw.example', ['*'])).toBe(true)
  })
})

describe('storage names', () => {
  it('removes path traversal characters', () => {
    expect(safeStorageName('../secret.json')).toBe('secret.json')
  })

  it('rejects empty names', () => {
    expect(() => safeStorageName('***')).toThrow('Storage name cannot be empty.')
  })
})

describe('files', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tldraw-storage-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads a missing JSON file as no data', async () => {
    await expect(readJsonFile(join(dir, 'missing.json'))).resolves.toBeUndefined()
  })

  it('stores an upload under its final name only once it is complete', async () => {
    const path = join(dir, 'asset.png')
    await writeLimitedStream(path, Readable.from([Buffer.from('image')]), 1024)
    expect(await readFile(path, 'utf8')).toBe('image')
    expect(await readdir(dir)).toEqual(['asset.png'])
  })

  it('leaves nothing behind when an upload is over the limit', async () => {
    const path = join(dir, 'large.bin')
    await expect(
      writeLimitedStream(path, Readable.from([Buffer.alloc(600), Buffer.alloc(600)]), 1000)
    ).rejects.toThrow('Upload exceeds 1000 bytes.')
    expect(await readdir(dir)).toEqual([])
  })

  it('never replaces an asset that already exists', async () => {
    const path = join(dir, 'taken.png')
    await writeFile(path, 'original')
    await expect(
      writeLimitedStream(path, Readable.from([Buffer.from('replacement')]), 1024)
    ).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await readFile(path, 'utf8')).toBe('original')
    expect(await readdir(dir)).toEqual(['taken.png'])
  })
})
