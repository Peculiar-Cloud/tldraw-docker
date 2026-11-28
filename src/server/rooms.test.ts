import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type RoomSnapshot, TLSocketRoom } from '@tldraw/sync-core'
import type { TLRecord } from 'tldraw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from './config.js'
import { RoomManager } from './rooms.js'

let dataDir: string
let managers: RoomManager[]

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'tldraw-rooms-'))
  managers = []
})

afterEach(async () => {
  for (const manager of managers) manager.closeAll()
  await rm(dataDir, { recursive: true, force: true })
})

async function newManager() {
  const manager = new RoomManager(loadConfig({ DATA_DIR: dataDir }))
  await manager.ensureStorage()
  managers.push(manager)
  return manager
}

function page(id: string) {
  return {
    id: `page:${id}`,
    typeName: 'page',
    name: id,
    index: 'a2',
    meta: {},
  } as unknown as TLRecord
}

function put(room: TLSocketRoom<TLRecord, void>, record: TLRecord) {
  room.storage.transaction((txn) => {
    txn.set(record.id, record)
  })
}

function hasRecord(room: TLSocketRoom<TLRecord, void>, id: string) {
  return room.storage.transaction((txn) => txn.get(id) !== undefined).result
}

describe('RoomManager', () => {
  it('returns the same room to every socket while it is open', async () => {
    const manager = await newManager()
    const [first, second] = await Promise.all([
      manager.makeOrLoadRoom('shared'),
      manager.makeOrLoadRoom('shared'),
    ])
    expect(first).toBe(second)
  })

  // The bug this replaced: a change lived only in memory until a flush two
  // seconds later, and a reconnect before then reopened the room from the
  // older file on disk, dropping the change.
  it('keeps a change made just before the room closed', async () => {
    const manager = await newManager()
    const room = await manager.makeOrLoadRoom('reload')
    put(room, page('drawn'))

    manager.closeAll()
    expect(room.isClosed()).toBe(true)

    const reopened = await manager.makeOrLoadRoom('reload')
    expect(reopened).not.toBe(room)
    expect(hasRecord(reopened, 'page:drawn')).toBe(true)
  })

  it('keeps every change across a process restart', async () => {
    const room = await (await newManager()).makeOrLoadRoom('restart')
    put(room, page('kept'))

    const afterRestart = await (await newManager()).makeOrLoadRoom('restart')
    expect(hasRecord(afterRestart, 'page:kept')).toBe(true)
  })

  it('imports a JSON snapshot from before SQLite once, and keeps it renamed', async () => {
    const legacy = new TLSocketRoom<TLRecord, void>({})
    put(legacy, page('legacy'))
    const snapshot = legacy.storage.getSnapshot?.() as RoomSnapshot
    legacy.close()
    const manager = await newManager()
    await writeFile(join(dataDir, 'rooms', 'old.json'), JSON.stringify(snapshot))

    const room = await manager.makeOrLoadRoom('old')
    expect(hasRecord(room, 'page:legacy')).toBe(true)
    expect((await readdir(join(dataDir, 'rooms'))).sort()).toEqual(['old.db', 'old.json.migrated'])

    // The database is the source from now on, even if a JSON file reappears.
    put(room, page('after-import'))
    await writeFile(join(dataDir, 'rooms', 'old.json'), JSON.stringify(snapshot))
    manager.closeAll()
    const reopened = await manager.makeOrLoadRoom('old')
    expect(hasRecord(reopened, 'page:after-import')).toBe(true)
  })

  it('refuses a corrupt JSON snapshot instead of opening an empty room over it', async () => {
    const manager = await newManager()
    const path = join(dataDir, 'rooms', 'broken.json')
    await writeFile(path, '{"documents": [')

    await expect(manager.makeOrLoadRoom('broken')).rejects.toThrow('is not valid JSON')
    expect(await readFile(path, 'utf8')).toBe('{"documents": [')

    // A later, valid room still opens: the failure did not wedge the queue.
    await expect(manager.makeOrLoadRoom('fine')).resolves.toBeInstanceOf(TLSocketRoom)
  })
})
