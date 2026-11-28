import { buildServer } from './app.js'
import { loadConfig } from './config.js'

const config = loadConfig()
const { app, roomManager } = await buildServer(config)

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

await app.listen({ host: '0.0.0.0', port: config.port })

// Every change is already in its room's database; closing only releases the
// sockets and the database files.
async function shutdown(signal: string) {
  app.log.info({ signal }, 'shutting down')
  await app.close()
  roomManager.closeAll()
  process.exit(0)
}
