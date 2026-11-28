# Changelog

All notable changes to this project will be documented here.

This project follows semantic versioning for published container releases.

## Unreleased

- Fixed: websocket sync. `/api/connect` answered every upgrade with a 500, because `@fastify/websocket` loaded after the route that needs it, and the client reconnected on every render (#41, #42).
- Changed: rooms are stored in SQLite (one database per room, tldraw's `SQLiteSyncStorage`), written on every change. Existing JSON rooms are imported on first open and kept as `<room>.json.migrated`.
- Fixed: the server could drop changes it had already received: a room whose last viewer left was replaced by its older file on disk when a client reconnected before the next two-second flush.
- Fixed: a corrupt room file is refused instead of being opened as an empty room and overwritten.
- Fixed: a failed upload no longer leaves a partial file under the asset's name.
- The image installs the pnpm version from `packageManager`, the same one CI uses.
- Initial rootless tldraw Docker image.
- Runtime license key configuration.
- File-backed room and asset persistence.
- GHCR publishing workflow with SBOM, provenance, attestations, and Trivy scanning.
- pnpm 11, React 19, Vite 8, TypeScript 6, and tldraw SDK 5.1.
