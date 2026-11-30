# MCP Service, Agent-Assisted Media Linking and Audio Similarity

Status: **design only, nothing implemented**. Written from a design discussion; items marked *(unverified)* were not confirmed in code and must be checked before implementation.

## Goals

1. Let an agent, through an MCP service, link new media files to catalog entries and fetch enrichment, reducing manual review work.
2. Let the agent retrieve SonoVault metadata even when no catalog entry exists yet, match a media file to SonoVault, and admit a catalog entry linked to that file.
3. Later: audio embeddings and similarity ("show related media", "suggest similar-sounding files").
4. Keep the MCP service in step with the catalog API as it evolves.

## Existing foundations (from `docs/api-design.md`, `README.md`)

- Reviewed media links: tick-and-accept matching worklist, guided Release reconciliation, whole-group Release association, inventory and individual review (schema 13).
- Media-led Beatport admission seeds searches from media tags; SonoVault equivalent is missing *(unverified)*.
- SonoVault/Beatport enrichment: lookup routes are transient and read-only; reviews freeze evidence (ETag, `catalogVersion`) before an explicit apply. Lookups are keyed by an existing Recording/Release id.
- The catalog holds the SonoVault key (`CatalogApi__SonoVaultApiKey`) and proxies Beatport through a broker; it never exposes provider credentials.
- OpenAPI is generated at `/openapi/v1.json` (Swashbuckle, `CatalogApiHost.cs`), with bearer / native session / trusted proxy auth.
- Design rules to respect: "no automatic acceptance", embeddings are candidate evidence, not identity authority; no audio reads by the catalog API.
- `embedding_document` tables exist; generation is not activated (`TODO.md`); only label embeddings are specified.

## Architecture decisions

- The MCP service is a thin HTTP client of the catalog API. No direct database, filesystem or audio access.
- SonoVault is reached **through the catalog** (single credential, cache, throttle), as Beatport is through its broker. The MCP service holds no provider keys.
- The MCP service uses its own bearer key (at least 32 non-whitespace characters, environment only).
- Provider results are labelled as evidence, not catalog data.

## Workstream A: SonoVault without a catalog entry

New read-only, transient catalog routes *(names are proposals)*:

- `POST /api/v1/enrichment/sonovault/recordings:search` (tags, ISRC, title/mix/artist, optional media id)
- `POST /api/v1/enrichment/sonovault/releases:search`
- `GET /api/v1/enrichment/sonovault/{kind}/{providerId}` (full metadata for a chosen candidate)

Then a reviewed admission path: candidate to preview, frozen review, apply that creates the catalog entry and links the media file, reusing the existing review/apply pattern and error mapping (429/502/503/504).

Agent-attributed writes:

- Record an actor (`agent` vs human) on links and admissions for audit and bulk revert.
- Confidence-gated acceptance, opt-in and explicit: auto-apply only for exact signals (for example ISRC plus duration), queue everything else for human review. This changes the current "no automatic acceptance" policy and needs an explicit decision.

## Workstream B: Keeping the MCP service in step with the API

- Generate tool definitions (name, parameters, schemas) from the OpenAPI document using endpoint `operationId`s; hand-written code only curates descriptions.
- Commit an `openapi/v1.json` snapshot; a catalog test fails when the live document differs, so API changes update the snapshot in the same PR.
- MCP CI checks: every curated tool maps to an existing operationId with matching parameter schema; report added or removed operations.
- OpenAPI diff against the previous snapshot in CI to flag breaking changes (require an MCP version bump).
- Startup handshake: MCP fetches `/openapi/v1.json` and disables affected tools or refuses to start on mismatch.
- Integration tests run against a temporary catalog, as existing API tests do.
- Contributor rule: API changes must update the OpenAPI snapshot and MCP tool mappings.

## Workstream C: Fingerprints, embeddings and similarity (later)

Decisions made:

- Embeddings are computed on a **library device** with direct media access and pushed to the catalog.
- Embeddings attach to a **fingerprint** record. Media files with the same audio fingerprint share one embedding and need no separate embedding work.
- A representative embedding is copied to (or referenced from) the **Recording** only after the media file is reliably linked to it.

Data model:

- Fingerprint: `(fingerprint, algorithm, version)` identifies audio; must be a perceptual fingerprint, not a file hash; exact match only, never fuzzy.
- Embedding: keyed by `(fingerprint, model, version)`, plus model name, dimensions and distance metric. Vectors from different models are never compared.
- Media file points at its fingerprint. Recording similarity is derived through accepted links.

Contract proposals:

- `POST /fingerprints:lookup` (batch) tells the device which fingerprints already have an embedding.
- `PUT /fingerprints/{fp}/embeddings/{model}` is idempotent and requires an authenticated device identity.
- Work queue: fingerprints missing an embedding for a model.
- `GET .../similar` for fingerprints and Recordings; "files sharing the same audio" relationship query.

Open decisions:

- Representative rule when several fingerprints link to one Recording (primary, best encode, or centroid).
- Prefer reference plus derived view over a physical copy, so unlinking never leaves stale data.
- Definition of "reliable link" (a reviewed, recorded outcome, not a low-confidence agent proposal).
- Vector storage and index (sqlite-vec vs brute force), backup interaction, retention and privacy of device-derived data.
- Model version changes: keep old vectors until replacements exist.
- Keep similarity separate from ordinary search and from identity decisions.

## MCP tool outline

Read: search catalog, inspect Recording/Release, list unlinked media, SonoVault search and get, matching worklist preview, frozen review read.
Propose/apply: create review, accept link, admit entity (gated, actor recorded).
Later: similar Recordings/fingerprints, shared-audio relationships.

## Delivery plan and progress

| # | Step | Status |
|---|------|--------|
| 1 | Entity-less SonoVault search/get routes with tests and `.http` examples | Not started |
| 2 | OpenAPI snapshot test and CI diff | Not started |
| 3 | Scaffold MCP server with read tools | Not started |
| 4 | Agent-attributed propose/apply with actor field and confidence policy | Not started |
| 5 | Reviewed SonoVault admission linked to media | Not started |
| 6 | Fingerprint and embedding routes, device ingest and queue | Not started |
| 7 | Similarity endpoints and MCP tools | Not started |

Update the status column as work lands, and link the PRs.
