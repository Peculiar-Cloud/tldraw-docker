import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as syncCore from '@tldraw/sync-core'
import type { TLRecord } from 'tldraw'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { buildServer } from './app.js'
import { loadConfig } from './config.js'

// A real tldraw handshake over a real socket. A unit test of the handler
// cannot catch the failure this guards against: @fastify/websocket registered
// without await turned /api/connect into a plain HTTP route (500 on every
// upgrade), and the published image shipped that way.

const ORIGIN = 'http://draw.test'
let dataDir: string
let server: Awaited<ReturnType<typeof buildServer>>
let baseUrl: string

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'tldraw-server-'))
  server = await buildServer(loadConfig({ DATA_DIR: dataDir, TRUSTED_ORIGINS: ORIGIN }), {
    logger: false,
    serveClient: false,
  })
  await server.app.listen({ host: '127.0.0.1', port: 0 })
  const { port } = server.app.server.address() as AddressInfo
  baseUrl = `ws://127.0.0.1:${port}`
})

afterAll(async () => {
  await server.app.close()
  server.roomManager.closeAll()
  await rm(dataDir, { recursive: true, force: true })
})

// What TLSyncClient sends first (sync-core's TLSyncClient.sendConnectMessage).
// The protocol version is exported at run time but left out of the types.
function connectRequest() {
  const schemaSource = new syncCore.TLSocketRoom<TLRecord, void>({})
  const schema = schemaSource.storage.getSnapshot?.().schema
  schemaSource.close()
  const { getTlsyncProtocolVersion } = syncCore as unknown as {
    getTlsyncProtocolVersion(): number
  }
  return {
    type: 'connect',
    connectRequestId: 'test-connect',
    schema,
    protocolVersion: getTlsyncProtocolVersion(),
    lastServerClock: -1,
  }
}

function open(room: string, origin = ORIGIN) {
  return new WebSocket(`${baseUrl}/api/connect/${room}?sessionId=test-session`, { origin })
}

function nextMessage(socket: WebSocket) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    socket.once('message', (data) => resolve(JSON.parse(String(data))))
    socket.once('close', (code, reason) => reject(new Error(`closed ${code} ${reason}`)))
    socket.once('error', reject)
  })
}

function closeCode(socket: WebSocket) {
  return new Promise<number>((resolve, reject) => {
    socket.once('close', (code) => resolve(code))
    socket.once('error', reject)
  })
}

describe('/api/connect', () => {
  it('upgrades and answers the tldraw connect request', async () => {
    const socket = open('handshake')
    const reply = nextMessage(socket)
    // Sent as soon as the socket opens, before the room has loaded, the way
    // the browser does it.
    socket.once('open', () => socket.send(JSON.stringify(connectRequest())))

    await expect(reply).resolves.toMatchObject({
      type: 'connect',
      connectRequestId: 'test-connect',
    })
    socket.close()
  })

  it('refuses an origin that is not trusted', async () => {
    const socket = open('handshake', 'http://elsewhere.test')
    expect(await closeCode(socket)).toBe(1008)
  })

  it('closes with 1011 when the room cannot be loaded', async () => {
    await writeFile(join(dataDir, 'rooms', 'corrupt.json'), '{')
    const socket = open('corrupt')
    expect(await closeCode(socket)).toBe(1011)
  })
})
