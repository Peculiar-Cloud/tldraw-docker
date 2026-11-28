import { access, constants } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import cors from '@fastify/cors'
import staticPlugin from '@fastify/static'
import websocketPlugin from '@fastify/websocket'
import fastify, { type FastifyRequest } from 'fastify'
import { loadAsset, storeAsset } from './assets.js'
import { type AppConfig, isOriginAllowed } from './config.js'
import { RoomManager } from './rooms.js'
import { unfurlBookmark } from './unfurl.js'

export interface BuildServerOptions {
  logger?: boolean
  serveClient?: boolean
}

export async function buildServer(config: AppConfig, options: BuildServerOptions = {}) {
  const roomManager = new RoomManager(config)
  const app = fastify({ logger: options.logger ?? true, bodyLimit: config.maxUploadBytes })

  await roomManager.ensureStorage()

  // Awaited on purpose: @fastify/websocket marks `{ websocket: true }` routes
  // from an onRoute hook, which exists only once the plugin has loaded. Without
  // the await, /api/connect is a plain HTTP route and every upgrade gets a 500.
  // server.test.ts opens a real websocket against it.
  await app.register(websocketPlugin)
  await app.register(cors, {
    origin: (origin, callback) => {
      callback(null, isOriginAllowed(origin, config.trustedOrigins))
    },
  })

  app.addContentTypeParser('*', (_request, _payload, done) => {
    done(null)
  })

  app.get('/healthz', async () => ({ ok: true }))

  app.get('/readyz', async (_request, reply) => {
    try {
      await access(config.dataDir, constants.R_OK | constants.W_OK)
      return { ok: true }
    } catch {
      return reply.code(503).send({ ok: false })
    }
  })

  app.get('/api/config', async () => ({
    appName: config.appName,
    enableUnfurl: config.enableUnfurl,
    licenseKey: config.licenseKey,
    maxUploadBytes: config.maxUploadBytes,
  }))

  app.get('/api/connect/:roomId', { websocket: true }, async (socket, request) => {
    if (!isOriginAllowed(request.headers.origin, config.trustedOrigins)) {
      socket.close(1008, 'Origin is not allowed.')
      return
    }

    // The client sends its connect request as soon as the socket opens, while
    // the room may still be loading from disk; keep those messages and replay
    // them once the room has the socket.
    const caught = roomManager.collectMessages(socket)

    let room: Awaited<ReturnType<RoomManager['makeOrLoadRoom']>>
    try {
      room = await roomManager.makeOrLoadRoom(readRouteParam(request, 'roomId'))
    } catch (error) {
      request.log.error({ error }, 'room could not be loaded')
      socket.close(1011, 'Room could not be loaded.')
      return
    }

    const sessionId = readQueryValue(request, 'sessionId') || crypto.randomUUID()
    room.handleSocketConnect({ sessionId, socket })
    socket.off('message', caught.listener)

    for (const message of caught.messages) {
      socket.emit('message', message)
    }
  })

  app.put('/api/uploads/:assetId', async (request, reply) => {
    try {
      await storeAsset(config, readRouteParam(request, 'assetId'), request)
      return { ok: true }
    } catch (error) {
      request.log.warn({ error }, 'asset upload failed')
      return reply.code(400).send({ ok: false })
    }
  })

  app.get('/api/uploads/:assetId', async (request, reply) => {
    try {
      const data = await loadAsset(config, readRouteParam(request, 'assetId'))
      return reply.send(data)
    } catch {
      return reply.code(404).send({ ok: false })
    }
  })

  app.get('/api/unfurl', async (request, reply) => {
    if (!config.enableUnfurl) {
      return reply.code(404).send({ ok: false })
    }

    const url = readQueryValue(request, 'url')
    if (!url) {
      return reply.code(400).send({ ok: false })
    }

    try {
      return await unfurlBookmark(url)
    } catch (error) {
      request.log.warn({ error }, 'unfurl failed')
      return reply.code(400).send({ ok: false })
    }
  })

  if (options.serveClient ?? process.env.NODE_ENV === 'production') {
    const serverDir = dirname(fileURLToPath(import.meta.url))
    const clientDir = resolve(serverDir, '..', 'client')

    await app.register(staticPlugin, {
      root: clientDir,
      prefix: '/',
    })

    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) {
        return reply.sendFile('index.html')
      }

      return reply.code(404).send({ ok: false })
    })
  }

  return { app, roomManager }
}

function readRouteParam(request: FastifyRequest, key: string) {
  const value = (request.params as Record<string, string | undefined>)[key]
  if (!value) throw new Error(`Missing route parameter: ${key}`)
  return value
}

function readQueryValue(request: FastifyRequest, key: string) {
  const value = (request.query as Record<string, string | undefined>)[key]
  return typeof value === 'string' ? value : undefined
}
