# Architecture

TLDraw Docker is intentionally small: one Node.js process serves the web app, websocket sync, uploads, and health endpoints.

## Runtime Components

| Component          | Responsibility                                           |
| ------------------ | -------------------------------------------------------- |
| Vite client        | React UI and tldraw editor.                              |
| Fastify server     | HTTP, websocket upgrade, health endpoints, static files. |
| tldraw sync        | Room collaboration over websockets.                      |
| Filesystem storage | Room snapshots and uploaded assets under `/data`.        |

## Request Flow

1. Browser loads the static app from the Node server.
2. Browser calls `/api/config` to receive public runtime settings.
3. Browser connects to `/api/connect/:roomId` over websockets.
4. The server opens the room's SQLite database under `/data/rooms`, creating it on first use.
5. Every change the room accepts is committed to that database before it is acknowledged.
6. Uploaded assets are stored under `/data/assets`.

## Persistence

The app is designed for a single container instance with persistent local storage. Run it with a named Docker volume or bind mount. For horizontal scaling, the storage and room coordination model would need to move to a shared backend.

Rooms use tldraw's `SQLiteSyncStorage` on Node's built-in `node:sqlite`, one database per room, as in tldraw's own server template. There is no flush interval and nothing held only in memory: a room closes when its last session leaves, and the next connection reopens it from its database. Older images wrote JSON snapshots every two seconds, and a client that reconnected within that window got the room back from the older file, without the changes the server had already accepted; tldraw 5 also deprecates the `initialSnapshot` and `onDataChange` options they relied on. Changes a browser has made but not yet sent are tldraw's own client state, outside this server.

- **One room, one `TLSocketRoom`.** `RoomManager` opens rooms one at a time, so two sockets that arrive together share the room instead of each opening its own and missing the other's changes.
- **A corrupt file stops the room, it is not replaced.** A legacy JSON snapshot that cannot be read closes the socket with 1011 and logs the error; only a missing file means a new room.
- **Uploads are complete or absent.** An upload is written to a temporary file and linked into place, so a failed or oversized upload leaves nothing, and an existing asset is never replaced.

The tests that hold these: `src/server/server.test.ts` (a real websocket handshake), `src/server/rooms.test.ts`, `src/server/storage.test.ts`. CI's container job also requires a 101 websocket upgrade from the built image, and runs `e2e/sync.e2e.ts` against it in Chrome: one connection while idle, two people seeing each other draw, and the drawing kept across a container restart.

## Non-Goals

- Authentication and authorization.
- Multi-tenant isolation.
- Horizontal room sharding.
- Managed database support.
- Object storage support.

Those are reasonable extensions, but this repository keeps the first public release focused on a reliable single-node deployment.
