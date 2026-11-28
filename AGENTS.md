# AGENTS.md

A self-hosted tldraw server: Fastify (`src/server`) and the tldraw client (`src/client`), one container. Design and persistence: `docs/architecture.md`.

- **Change the server only through public tldraw APIs,** following tldraw's own server template (`templates/simple-server-example` upstream). This repo wraps the SDK; it never patches it, so Renovate's SDK updates stay mechanical.
- **Anything that touches `/api/connect`, plugin registration or rooms must keep `src/server/server.test.ts` passing:** it opens a real websocket and completes a tldraw handshake. Health checks alone once passed while every upgrade failed.
- **Await every `app.register()`.** Fastify's types exempt it from `no-floating-promises`, so lint cannot catch a missing await; the handshake test does.
- **Run `pnpm check` before committing** (lint, format, typecheck including the server tests, tests).
