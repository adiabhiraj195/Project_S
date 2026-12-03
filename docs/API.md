# API Contracts (`/api/v1`)

All endpoints return standardized envelopes:

- Success: `{ "data": <payload>, "meta"?: <pagination_or_context> }`
- Error: `{ "error": { "code": "...", "message": "...", "requestId": "..." } }`

## Authentication & Security

- Sessions use HTTP-only cookies (`se_session`, `SameSite=Lax`) backed by `sessions` in PostgreSQL.
- State-changing authenticated endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) verify `Origin` (when present) and require `X-CSRF-Token` matching the session CSRF token.
- `POST /api/v1/auth/register` and `POST /api/v1/auth/login` are rate-limited.

## Implemented Endpoints (Through Phase 17)

- `GET /health`, `GET /ready`, `GET /api/v1/health`, `GET /api/v1/ready`
- `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`
- Universes: `POST/GET /api/v1/universes`, `GET/PATCH/DELETE /api/v1/universes/:universeId`, `GET /versions`, `POST /approve`, `POST /reject`, `POST /generate` (`202 Accepted`), `GET/POST /rules`, `PATCH/DELETE /rules/:ruleId`, `GET/POST /locations`, `PATCH /locations/:locationId`
- Characters & Relationships: `GET/POST /api/v1/universes/:universeId/characters`, `GET/PATCH /api/v1/characters/:characterId`, `GET/POST /api/v1/universes/:universeId/relationships`, `PATCH /api/v1/relationships/:relationshipId`
- Story Arcs & Roadmap: `POST/GET /api/v1/universes/:universeId/arcs`, `GET/PATCH /api/v1/arcs/:arcId`, `POST /approve`, `POST /reject`, `POST /generate` (`202 Accepted`), `GET /versions`, `GET /phases`, `GET /plot-threads`, `GET /roadmap`, `POST /roadmap/reorder`, `PATCH /api/v1/roadmap-items/:itemId`
- Episodes & Proposals: `POST/GET /api/v1/universes/:universeId/episodes`, `GET/PATCH /api/v1/episodes/:episodeId`, `POST /generate` (`202 Accepted`), `POST /regenerate` (`202 Accepted`), `POST /publish` (`200 OK`), `GET /versions`, `GET /versions/:versionId`, `GET /proposals`, `GET /audio` (`TtsAudioStatus`), `GET/PUT /playback-progress`
- Proposed Memory Changes: `POST /api/v1/proposed-changes/:changeId/approve`, `POST /api/v1/proposed-changes/:changeId/reject`, `PATCH /api/v1/proposed-changes/:changeId`
- Generation Runs & Jobs: `GET /api/v1/generation-runs`, `GET /api/v1/generation-runs/:runId`, `GET /api/v1/generation-runs/:runId/proposals`, `GET /api/v1/generation-runs/:runId/events` (SSE), `POST /api/v1/generation-runs/:runId/review` (`202 Accepted`), `GET /api/v1/jobs/:jobId`
