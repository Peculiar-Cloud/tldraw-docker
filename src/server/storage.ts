import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { link, mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join, normalize, resolve } from 'node:path'
import { Transform, type TransformCallback } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export function safeStorageName(input: string) {
  const decoded = decodeURIComponent(input)
  const normalized = decoded
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^\.+/, '')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 160)

  if (!normalized) {
    throw new Error('Storage name cannot be empty.')
  }

  return normalized
}

export function safeJoin(baseDir: string, unsafeName: string) {
  const base = resolve(baseDir)
  const target = resolve(base, normalize(safeStorageName(unsafeName)))

  if (!target.startsWith(`${base}/`) && target !== base) {
    throw new Error('Resolved path escaped the storage directory.')
  }

  return target
}

// A missing file is the only error that means "no data": an unreadable or
// corrupt file must stop the caller, because treating it as empty lets the
// next write replace whatever was left in it.
export async function readJsonFile<T>(path: string): Promise<T | undefined> {
  let data: string
  try {
    data = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }

  try {
    return JSON.parse(data) as T
  } catch (error) {
    throw new Error(`${path} is not valid JSON`, { cause: error })
  }
}

// Writes to a temporary file and links it into place, so a crash or a
// rejected upload never leaves a partial file under the final name, and an
// existing file is never replaced (link fails with EEXIST).
export async function writeLimitedStream(
  path: string,
  stream: NodeJS.ReadableStream,
  maxBytes: number
) {
  await mkdir(dirname(path), { recursive: true })

  let bytes = 0
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
      bytes += chunk.byteLength
      if (bytes > maxBytes) {
        callback(new Error(`Upload exceeds ${maxBytes} bytes.`))
        return
      }
      callback(null, chunk)
    },
  })

  const temporaryPath = `${path}.${randomUUID()}.partial`
  try {
    await pipeline(stream, limiter, createWriteStream(temporaryPath, { flags: 'wx', flush: true }))
    await link(temporaryPath, path)
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

export function buildRoomPath(dataDir: string, roomId: string) {
  return safeJoin(join(dataDir, 'rooms'), `${roomId}.db`)
}

// Rooms were JSON snapshots before they moved to SQLite; RoomManager imports
// one the first time its room opens.
export function buildLegacyRoomPath(dataDir: string, roomId: string) {
  return safeJoin(join(dataDir, 'rooms'), `${roomId}.json`)
}

export function buildAssetPath(dataDir: string, assetId: string) {
  return safeJoin(join(dataDir, 'assets'), assetId)
}
