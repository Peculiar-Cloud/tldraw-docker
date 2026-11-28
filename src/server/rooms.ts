import { mkdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  NodeSqliteWrapper,
  type RoomSnapshot,
  SQLiteSyncStorage,
  TLSocketRoom,
} from '@tldraw/sync-core'
import type { TLRecord } from 'tldraw'
import type { RawData } from 'ws'
import type { AppConfig } from './config.js'
import { buildLegacyRoomPath, buildRoomPath, readJsonFile, safeStorageName } from './storage.js'

interface OpenRoom {
  db: DatabaseSync
  room: TLSocketRoom<TLRecord, void>
}

// One SQLite database per room under <DATA_DIR>/rooms, as in tldraw's own
// server template. SQLiteSyncStorage commits every change as it arrives, so a
// room has no unsaved state: closing it (its last session left) or stopping
// the process loses nothing, and a client that reconnects gets the room back
// from its database. rooms.test.ts covers the reconnect.
export class RoomManager {
  private readonly rooms = new Map<string, OpenRoom>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly config: AppConfig) {}

  async ensureStorage() {
    await mkdir(join(this.config.dataDir, 'rooms'), { recursive: true })
    await mkdir(join(this.config.dataDir, 'assets'), { recursive: true })
  }

  // Serialized, so two sockets arriving together for a room that is not open
  // yet share one TLSocketRoom (two would not see each other's changes).
  makeOrLoadRoom(rawRoomId: string): Promise<TLSocketRoom<TLRecord, void>> {
    return this.serialize(async () => {
      const roomId = safeStorageName(rawRoomId)
      const existing = this.rooms.get(roomId)
      if (existing && !existing.room.isClosed()) {
        return existing.room
      }

      const db = new DatabaseSync(buildRoomPath(this.config.dataDir, roomId))
      try {
        const sql = new NodeSqliteWrapper(db)
        const legacyPath = buildLegacyRoomPath(this.config.dataDir, roomId)
        const legacySnapshot = SQLiteSyncStorage.hasBeenInitialized(sql)
          ? undefined
          : await readJsonFile<RoomSnapshot>(legacyPath)
        const storage = new SQLiteSyncStorage<TLRecord>({ sql, snapshot: legacySnapshot })
        if (legacySnapshot) {
          // The room is in its database now. Keep the old snapshot beside it,
          // renamed so it is never read again.
          await rename(legacyPath, `${legacyPath}.migrated`)
        }

        const room = new TLSocketRoom<TLRecord, void>({
          storage,
          onSessionRemoved: (closingRoom, args) => {
            if (args.numSessionsRemaining === 0) {
              this.closeRoom(roomId, closingRoom)
            }
          },
        })
        this.rooms.set(roomId, { db, room })
        return room
      } catch (error) {
        db.close()
        throw error
      }
    })
  }

  closeAll() {
    for (const [roomId, { room }] of this.rooms) {
      this.closeRoom(roomId, room)
    }
  }

  collectMessages(socket: { on(event: 'message', listener: (message: RawData) => void): void }) {
    const messages: RawData[] = []
    const listener = (message: RawData) => messages.push(message)
    socket.on('message', listener)
    return { messages, listener }
  }

  private closeRoom(roomId: string, room: TLSocketRoom<TLRecord, void>) {
    const open = this.rooms.get(roomId)
    if (!open || open.room !== room) return

    room.close()
    open.db.close()
    this.rooms.delete(roomId)
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task)
    this.queue = result.catch(() => undefined)
    return result
  }
}
