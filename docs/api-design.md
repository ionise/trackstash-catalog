# Catalog API Design Intent

## Native administrator session

All session routes are `Cache-Control: no-store` and remain behind the configured loopback or trusted-proxy access checks. No bearer key is needed to call them. Bearer keys, native login, and trusted proxy identity are optional authentication modes, with at least one required; OpenAPI advertises the configured schemes. An explicit `Authorization` header must match a configured bearer key; it never falls back to a cookie or proxy identity.

| Request | Response |
| --- | --- |
| `GET /api/v1/session` | `200` with `{available, authenticated}`. `available` means native credentials are configured; `authenticated` means a valid native cookie or trusted proxy identity is present (not an API-key login). When proxy identity is present, also returns `proxyUser` and `proxyLogoutPath`. |
| `POST /api/v1/session` | Send JSON `{username,password}`. `204` sets a new cookie and revokes any session presented with the request. |
| `DELETE /api/v1/session` | `204` clears the cookie and revokes the presented session. Idempotent, including with native mode off. |

POST and DELETE require one exact same-origin `Origin` header, including in loopback mode; missing, different, or multiple origins are `403`. Cookie- and proxy-identity-authenticated catalog mutations enforce the same rule. Additional loopback CORS origins are only for API-key clients. Login errors are generic Problem Details: `400` invalid input, `401` wrong username or password, `404` native login disabled, `413` body over 4 KiB, `415` non-JSON, `429` throttled (with `Retry-After`). At most five credential verifications are admitted per rolling minute per process, shared across all usernames and clients. This bounds hashing work but also lets a client with access to the login route temporarily exhaust the limit; consider an additional gateway rate limit on LAN.

Cookies are host-only, HttpOnly and SameSite=Strict; the trusted HTTPS proxy mode uses a Secure `__Host-` cookie. HTTP loopback does not require the Secure attribute. Sessions use opaque random tokens with only digests stored in process memory, expire after eight hours without renewal, and are limited to 128 active sessions per process (oldest evicted first). Run one API instance. Restarts clear sessions and throttling state; there is no MFA, per-user audit identity or session persistence. See [settings and password provisioning](../README.md#optional-native-administrator-login).

## Reviewed media links (schema 13)

### Tick-and-accept matching worklist

`POST /api/v1/media-match-proposals` accepts `{mediaIds:[1,2]}` (1–100 distinct positive scanner identities), returns `{version,files}` with original ETag and no-store, and never reads audio. Each file has metadata, candidates/evidence/blockers, a unique supported suggestion if any, existing link/registration state and `classification=unclassified|unofficial`. Candidate discovery uses valid ISRC, bounded title search, known linked-copy identities and complementary tags from exact stored algorithm/version-matched fingerprints across configured libraries/groups. Known contradictions are never voted away, including conflicting copy artists, mixes and durations when the Catalog has no corresponding value. Composite evidence identifies which media row supplied each missing field; it does not modify file tags or Catalog metadata. It cannot override present contradictory tags or assume Original Mix. An incomplete (>100 results) candidate search blocks acceptance rather than claiming uniqueness. At most 1000 related copy rows are inspected per preview.

A reviewed accepted/manual linked-copy snapshot with the same exact fingerprint/path provides a distinct **manual linked-audio choice**, even where tagged ISRC/title/mix/Artist/duration differ or corroboration is incomplete. Status is `Needs manual review: matches linked audio`; original tag blockers are retained in evidence as `Metadata warning:` entries, not silently discarded. No unique supported suggestion is made for this exception. Preparation verifies the supporting copy against its accepted Catalog byte hash, stores it as a dependency, and acceptance rechecks the frozen hash and current proposal context. Rejected/unreviewed links, mismatched snapshots, different/missing fingerprints, sidecar conflicts and existing registrations cannot use it. It is explicit human judgement over historical fingerprint evidence, not an automatic tag correction.

`POST /api/v1/media-match-reviews` requires the original proposal `If-Match` and `{mediaIds,selections:[{mediaId,recordingId,classification}]}`. `mediaIds` is the complete preview set; selections are distinct members and specify an eligible existing Recording and/or a classification. Null means no change; `classification` accepts `unofficial` or `unclassified` (explicit clear). Unknown/repeated fields, duplicate/out-of-scope identities, conflicts and replacement links are rejected. Only files actually being linked and their composite-supporting copies are byte/sidecar verified. Missing SHA-256 is calculated and frozen without scanner writes. Classification-only selections do not read media. Rechecks scanner/Catalog/registration/classification state before saving a frozen `MediaMatches` review; 201, Location `/api/v1/media-match-reviews/{id}`, original review ETag, no-store.

`GET` at the Location returns frozen selections and any outcome. `POST .../{id}/apply` requires the original review `If-Match` and **only** `{confirmed:true}`: explicit selection/acceptance supplies the system-generated judgement reason, not a user-typed explanation. Revalidates dependencies' frozen byte hashes, scoped sidecars and proposal context, then atomically saves all selected existing Recording links, classifications and immutable per-file/batch audits. No Release association, Label/pseudolabel, Recording, Release, placement, purchase or filesystem changes are made. Classification is media-only, scanner-source-scoped and independent of Catalog Label/Release identity; the latest accepted classification is selected by monotonic transaction revision, including when timestamps are equal. Accepted batches/classifications live in the Catalog database, not scanner/settings JSON. Same-review replay returns the original outcome without scanner/audio reads. Missing ETag 428, bad selection 400/409, stale context 412, expiry after 24h 410. Other review endpoints reject this payload type.

`GET /api/v1/media` additionally accepts `classification=unofficial|unclassified` and `pageSize=25|50|100` (default 25). Classification filtering precedes whole-inventory metadata grouping and pagination. The matching GUI starts at 100 files/page and keeps checkbox selections page-local; its proposal-status filter explicitly applies only to the current page. Existing inventory/group defaults remain unchanged. Current matching history is bounded to 1000 accepted batches; a larger history raises `media_history_limit`, never a silent default classification.

### Media-led Beatport admission

The worklist's **Find Release and admit** dialog seeds `GET /beatport/releases?q=...` from embedded Release/album/title tags, shows the chosen Release's tracks and carries selected-page exact-fingerprint copies through reviewed admission to media matching. Existing Catalog Releases skip admission. `POST /api/v1/beatport/releases/{id}/prepare-import` explicitly caches missing Release/track metadata through the broker, returning the same `BeatportBackfillResult` completeness diagnostics as backfill. It supports non-purchase Releases and never changes corpus/purchase flags, canonical entities or media metadata. The existing source reader allows cached non-corpus inspections only when internal `PurchaseReleaseQuery.AllowCachedRelease=true`; normal purchase queries, inspection and batch queues remain corpus-only. Such inspections report `SourceKind=catalog_cache`. The reviewed importer opts in, preserving complete-source, Label, identity, ETag, audit and replay checks.

`POST /api/v1/manual-media-reviews` verifies a scanner file and freezes its current registration, selected existing Recording, metadata conflicts and sidecar evidence. `POST /api/v1/manual-media-reviews/{id}/apply` requires the review ETag and explicit confirmation, then atomically links or reassigns that file with an immutable audit of the previous state. `GET /api/v1/manual-media-reviews/{id}` recovers the review and outcome; identical retries return the saved outcome. Scanner, file, prior registration, Recording or sidecar changes block apply. Other copies of identical bytes linked to a different Recording remain a conflict. No fingerprints or Release associations are inferred.

Admission and media linking remain deliberately separate transactions, visibly staged within one dialog. After import the GUI loads fresh media proposals, then explicit tick-and-accept links them; verification failures retain the admitted Release and expose retry/recovery. No implicit whole-group Release association or claim that both saves are atomic. Missing Labels still require Label maintenance. No typed reason is required in either review.

### Guided Release reconciliation

`GET /api/v1/media-reconciliation?groupKey={key}&releaseId={id}` returns whole-group metadata, existing Release Recordings in placement order, per-file candidate evidence/blockers, unique supported proposals, existing registrations/links and whether the group is already associated with this Release. Returns original proposal ETag and no-store. Preview does not read media bytes. Each group and Release Recording list is bounded to 100. Only existing placed Recordings are candidates. Known title+mix suffixes are compared against the explicitly known Catalog mix, never guessed. Exact stored algorithm/version-namespaced fingerprints can corroborate incomplete copies from independently supported metadata matches in this same group; known contradictions and incompatible existing registrations prevent corroboration. Multiple supported candidates are not automatically selected.

`POST /api/v1/media-reconciliation-reviews` requires original proposal `If-Match` and `{groupKey,releaseId,selections:[{mediaId,recordingId}]}`. It rejects duplicate/out-of-group IDs, non-Release Recordings, blockers, existing registrations and unknown/repeated fields. It verifies selected media and any fingerprint-supporting copy against scanner SHA-256, current file state and scoped sidecars, rechecks proposal state and saves only a frozen `MediaReconciliation` review. Supporting files are verified once per preparation, even if multiple selections depend on them. Returns 201, Location `/api/v1/media-reconciliation-reviews/{id}`, original review ETag and no-store. No links or Release association are saved at preparation.

`GET` at the review Location returns frozen evidence and saved outcome. `POST .../{id}/apply` requires original review `If-Match` and `{reason,confirmed:true}`. Rechecks source/group membership/tags, Release/placements/Recording/Artist context, existing links, bytes and sidecars (including dependencies), and rejects changes without partial Catalog writes. It saves per-file media registrations/explicit manual Recording matches, immutable per-file and Release-group reviews/audits and the batch audit in one transaction. Identical existing whole-group Release associations are reused; different associations and existing file identities are never replaced. Unselected files are not linked; no Recordings/placements, ownership evidence, media copies, tags or scanner data are created/changed. Missing ETag 428; invalid selection 400/409; stale proposal/context 412; expired frozen review (24h) 410. Identical applied replay with the original ETag/reason returns the original result without scanner/audio reads; changed reason 409. Type guards prevent applying reconciliation through other enrichment/media review endpoints.

### Inventory and individual review

Track and Recording responses add `linkedCopyCount`, counting accepted/manual linked media registrations exactly (not the bounded 100-copy detail list, live filesystem presence or backup coverage). Track-page counts are cached per Recording within a request so repeated placements do not repeat the count query. Shared GUI rows lazily load `/recordings/{id}/media` only when expanded.

`GET /api/v1/recordings/{id}/media` retains existing path/hash/date fields and adds `library`, current `libraryName` (including disabled libraries), extension-derived `format` and `fingerprintKey` from the linked scanner metadata snapshot. Fingerprint keys already namespace stored algorithm/version; equal keys indicate exact stored fingerprint matches, not fresh audio verification or lossless decoded-sample equality. No scanner/media reads are needed. Non-scanner registrations resolve locations from configured roots and have no invented fingerprint evidence; malformed scanner snapshots fail explicitly with `media_evidence_invalid`.

Explicit media verification calculates missing/blank scanner SHA-256 values without writing the scanner. Preparation freezes each computed hash in the individual `MediaLinkReview.VerifiedSha256` or reconciliation dependency's `VerifiedSha256`; acceptance requires that frozen byte hash, not a new unconstrained baseline. Supporting copies are also frozen/reverified. Older reconciliation reviews without the dependency field use their valid stored scanner hashes; missing both requires a new review. Nonempty malformed hashes return `media_hash_invalid`, and mismatches against an existing scanner hash remain `media_changed`. Audio-equivalent files are allowed different byte hashes; stored fingerprints are corroboration, not current audio or backup proof.

`GET /api/v1/media?library={stable-library-id}&q={metadata-search}&page=1` returns 25 historical scanner files/page, enabled library IDs and a `libraryNames` ID-to-display-name map; unknown/repeated query fields are rejected. Scanner reads are read-only and bounded to 100,000 rows; incompatible metadata schema is an explicit 409. Approved absolute roots come from saved library settings (initially seeded by `CatalogApi:MediaLibraries`), alongside `ScannerDatabasePath`. Absolute paths are returned to authenticated local clients for review, never accepted in media link bodies or exposed through an audio-serving endpoint.

`GET /api/v1/media-libraries` returns `{libraries:[{id,name,root,enabled}],version}`, original ETag and no-store. `PATCH /api/v1/media-libraries` requires original `If-Match` plus `{libraries,confirmed:true}`; unknown/repeated nested fields, missing values, relative/whole-filesystem roots, duplicate IDs/names/enabled roots, removal of existing IDs and more than 32 libraries are rejected. Names are independent of IDs, roots and roles. Existing IDs must remain; use `enabled:false` instead of deletion. A successful explicit save atomically replaces a bounded JSON settings file, using an exclusive writer lease and optimistic concurrency. Default location is `<Catalog database path>.media-libraries.json`; override with absolute `CatalogApi:MediaLibrarySettingsPath` ending in `.json`. Its parent must exist/be writable. Saved settings override environment defaults and survive restart; they are deployment configuration **outside database ZIP backup scope**. Invalid/unreadable stored settings return explicit errors, not defaults. No live migration, scanner writes, scanning, file moves or media association edits occur. Subsequent requests use saved settings immediately; in-flight requests retain their library snapshot. Renaming does not alter scoped file IDs/frozen metadata evidence, and association displays resolve current names. Missing ETag is 428, stale version 412, invalid input 400 and unavailable/invalid settings 409.

Media browsing also accepts literal substring `label`, `release`, `artist`, `track` filters (maximum 200 characters), `sort=title|label|release|artist|library`, `direction=asc|desc`, `groupBy=none|label|release|artist|track|fingerprint`, and an opaque `groupKey` to drill into that grouping. Search `q` is embedded metadata only, not paths. Grouping applies to the complete filtered inventory before 25-group pagination; `total` counts matching files, `groupTotal` counts groups, `groups` holds summaries, and `items` holds only individual/drilled files. Stable ID ties preserve pagination. Release keys include Label and Release/album; missing releases/tracks/fingerprints are not assumed identical. Versioned latest complete acoustic fingerprints are grouped exactly with algorithm/version namespace, falling back to separately namespaced legacy fingerprints. Optional scanner label/release/fingerprint columns/tables are detected without altering scanner schema. No fuzzy match, filesystem walk or audio reads occur. Library sorting uses configured display names; the GUI resolves those names and keeps paths out of list cells.

`POST /api/v1/media-release-reviews` accepts only `{groupKey,releaseId}` and freezes a server-derived complete Release group (at most 100 files), its scanner source and Catalog Release/labels/credits/placements context. Client metadata and list filters cannot define review membership. Returns 201, Location `/api/v1/media-release-reviews/{id}`, original ETag and no-store. `GET` at that Location returns evidence and outcome. `POST .../{id}/apply` requires original `If-Match` and `{reason,confirmed}`; it validates source, full group metadata/membership, Release context, expiry and previous member associations before saving a permanent immutable `MediaReleaseGroup` review/apply association in schema 13. Identical replay succeeds without scanner reads; changed reason is 409; stale context is 412; expiry is 410. No existing association replacement, Recording match/placement changes, audio reads or ownership assertions. `GET /api/v1/releases/{id}/media-groups` returns accepted group associations; Media group summaries also expose the associated Release. Typed association listing is bounded to 1000 with an overflow error. Recording-link, Release-group and enrichment reviews cannot be applied through each other's endpoints.

`GET /api/v1/media/{scanner-id}/candidates` uses tagged ISRC and bounded title search, then compares title, explicit mix (including known mix appended in a tagged title), primary Artist and duration. All available contradictory evidence blocks acceptance. ISRC without full independent corroboration requires explicit manual version review; missing mix is not filled in. IDs are namespaced by the absolute scanner database source before canonical media registration.

`POST /api/v1/media/{scanner-id}/link-reviews` accepts only `{recordingId}` from a server-derived candidate. It verifies size and SHA-256 (60-second deadline), approved nonsymlink paths and any adjacent schema-4 `.trackstash-release.json` (maximum 1 MiB, uniquely scoped local-file ID/current-relative-path, title/mix/ISRC/provider conflicts). Missing sidecars are allowed; they are Library identity evidence, never canonical Recording IDs. Returns 201 with Location `/api/v1/media-link-reviews/{id}`, original ETag and no-store. Only frozen review history is saved, not media or matches. Explicit verification may hydrate cloud files.

`GET /api/v1/media-link-reviews/{id}` returns frozen evidence/outcome and original ETag. `POST /api/v1/media-link-reviews/{id}/apply` accepts only `{reason,confirmed}` with original `If-Match`. It rechecks scanner source/metadata, hashes file bytes again, checks sidecar and Recording/credits/Artist snapshots, then atomically registers media, saves a Manual match with explicit-review authority (not an invented numeric confidence), and saves permanent audit in the existing schema-13 review tables. Existing paths/identities/matches are not overwritten; additional copies can link to the same Recording, but identical bytes associated with another Recording block linking. Identical reason/confirmation replay returns the saved result without filesystem reads. Changed intent conflicts, unapplied reviews expire at 24 hours, stale evidence is 412, unavailable/conflicting media is 409, missing ETag is 428 and hash timeout is 504.

`GET /api/v1/recordings/{id}/media` lists up to 100 accepted/manual media associations with path, hash and registration timestamp. It is not a fresh file/backup availability check; lists above that bound return an explicit 409. All Media routes use existing bearer/origin, bounded JSON and no-store policies. No provider calls, new Recordings, tag/sidecar writes, audio transfers, acquisition assertions or live migrations occur. See [workflow and configuration](../README.md#reviewed-filesystem-media-links) and [HTTP examples](../src/TrackStash.Catalog.Api/Media.http).

## Reviewed SonoVault and Beatport enrichment (schema 13)

Lookup routes remain transient/read-only. `POST /api/v1/{recordings|releases}/{id}/enrichment/{sonovault|beatport}/reviews` accepts only `candidateId`, optional SonoVault Release `editionId`, and the original lookup's `catalogVersion`. It explicitly fetches the chosen candidate, freezes validated proposals/evidence with full catalog state, and returns 201 with review Location and a strong ETag. SonoVault Recordings use two provider calls (metadata and platform links); Beatport Recordings use one broker call, and Beatport Releases use two broker calls (Release and first 100 tracks). Client-supplied metadata is rejected.

SonoVault candidates can include `metadata.externalLinks: [{ source, externalId, url }]`. Selecting `ExternalLinks` saves HTTPS provider-reported destinations additively in the SonoVault reference's provenance and accepts that SonoVault identity under the existing ownership/conflict checks. These are not cross-provider canonical identity assignments. Recording and Release detail reference DTOs expose the optional `externalLinks` collection without exposing raw payloads. Release links distinguish edition URLs from MusicBrainz release-group URLs; neither identifies a selected catalog edition automatically. Metadata searches and Release track batches do not fan out track-link requests.

`GET /api/v1/enrichment-reviews/{id}` returns the immutable review and saved outcome. `POST /api/v1/enrichment-reviews/{id}/apply` requires original `If-Match`, non-empty distinct `fields`, review `reason`, boolean `confirmed`, and optional `preferredGenre` only when its field is selected. The transaction rechecks catalog state and same-kind provider/ISRC ownership, preserves all unselected fields and linked identities, and saves permanent before/after/source history. Identical replay returns the original outcome; changed intent conflicts. Reviews expire after 24 hours.

Recording fields cover title, separately verified mix, valid ISRC, BPM, key with notation, genres/subgenres and explicit preferred classification; duration remains evidence only. SonoVault Release edition fields cover catalog number, barcode and validated exact date; group/year/month dates are never coerced to an edition day. Beatport Releases offer title, catalog number and exact `yyyy-MM-dd` publish date, with no edition selector or invented barcode/genre. `SonoVaultIdentity` and `BeatportIdentity` are source-specific, separate, additive non-primary-reference decisions; each frozen review offers only its own provider identity. Numerical identity ownership checks stay within the same provider/entity kind and preserve other provider refs. Credits, Label links and provider tracklists need canonical identity mapping and remain evidence. Artist/Label metadata apply is not enabled; artwork remains a separate reviewed workflow.

Label identity can be saved separately: `POST /api/v1/labels/{id}/enrichment/sonovault/accept` accepts `{candidateId,confirmed:true}` with the label ETag matching the lookup's `catalogVersion`. It refetches the selected SonoVault label, checks identity ownership and label version transactionally, and stores an accepted identity observation without overwriting label fields. The special "Not on Label" placeholder is rejected. A stale ETag returns 412, including after an uncertain successful write; reload the label before retrying. Name agreement alone is not proof of identity.

One catalog Label can hold multiple SonoVault IDs, while each ID must belong to at most one catalog Label. `POST /api/v1/labels/{id}/enrichment/sonovault?byName=true` explicitly searches the catalog Label name even when it already has SonoVault identities. Supply `byName=true` on subsequent cursor pages too. The GUI can add further identities and remove each individually; no provider records are merged.

`DELETE /api/v1/labels/{id}/enrichment/sonovault/identities/{candidateId}` removes one stored identity with the current label `If-Match`, recording a rejected identity observation in the same transaction. It preserves all other references and label details and makes no provider request. A missing identity returns 404; a stale label returns 412. A replacement can then be searched for and saved through the existing acceptance endpoint.

Artist and Release identity resolution can use a catalog track as evidence. `POST /api/v1/enrichment/sonovault/tracks/beatport/{beatportTrackId}` makes at most two SonoVault requests and does not change catalog data. It first verifies that SonoVault reports the requested Beatport ID; a mismatch cannot produce usable evidence. The returned artist credits, ISRC, and representative releases are evidence, not proof: a representative release may differ from the catalog edition or compilation.

On a confirmed match, the response includes an opaque `evidenceId`, held in process memory for 30 minutes and lost on restart. `POST /api/v1/{artists|releases}/{id}/enrichment/sonovault/accept` requires the current entity `If-Match` and `{candidateId,confirmed:true}`; add `evidenceId`, `releaseId`, and `placementId` together to retain track evidence. The server verifies the reported candidate, current placement and Beatport reference, and the entity's track relationship before saving and again transactionally. Missing/expired evidence returns 409 and changed catalog state returns 412. Accepting a new ID refetches the selected artist or release once; evidence lookup and this refetch can cost up to three requests in total. The saved reference and audit retain the reviewed evidence; names, credits and other metadata are not overwritten.

For a representative Release, the GUI can explicitly fetch the candidate's editions (one additional provider request) and compare their source IDs, catalog numbers and barcodes with the catalog Release before deciding. Missing edition data is not a mismatch and a group match does not establish a specific edition.

Multiple SonoVault IDs may be associated with an Artist or Release, but each ID belongs to at most one entity of that kind. `?byName=true` explicitly searches for additional candidates. `DELETE /api/v1/{artists|releases}/{id}/enrichment/sonovault/identities/{candidateId}` with the current entity `If-Match` removes one reference and records the decision without a provider request. These are explicit, reversible decisions, not merges of provider records. Request pacing is per running catalog instance; other clients or instances share the subscription quota independently.

An unlinked Label's name lookup returns at most ten candidates and an optional `nextCursor`. Send that value as the `cursor` query parameter to the same lookup endpoint to explicitly retrieve one more page. Each request consumes at most one SonoVault request; repeated or invalid cursors fail rather than loop. Clients must compare the catalog version across pages and restart if it changed.

`POST /api/v1/labels/{id}/enrichment/sonovault/candidates/{candidateId}/releases` returns one page of SonoVault-reported Releases, their reported Label IDs where available, a cursor and the Catalog Label version. Release-candidate details expose each edition's optional SonoVault `labelId` alongside its source and external ID. These values are evidence, not accepted identities: a grouped Release may contain editions from different Labels. No Artist list is fetched and neither endpoint saves changes.

`POST /api/v1/recordings/{id}/enrichment/beatport` loads authoritative catalog metadata and uses the broker's `/v4/catalog/tracks/` resources: accepted ID first, otherwise ISRC, otherwise bounded title/mix search with one known primary Artist filter. Multiple primary Artists are compared locally. Title, mix and musical `key.name` remain separate typed values. A provider ID or ISRC match does not establish canonical version identity. Each lookup is one broker call, at most ten candidates, without automatic pagination/retries.

Routes use existing bearer/origin, JSON-bound and no-store policies. Missing resources return 404, invalid selections 400, unsupported schema or identity conflicts 409, expiry 410, catalog/review-version changes 412 and absent `If-Match` 428. Provider failures retain existing 429/502/503/504 mappings. Lookup stays available before migration; review requires schema 13 without auto-migration. Read detail/track/Artist track-appearance projections expose canonical `musicalMetadata`; see [request examples](../src/TrackStash.Catalog.Api/Enrichment.http) and [review UX](../README.md#reviewed-sonovault-apply-recordings-and-releases-schema-13).

## Reviewed Beatport Release track batches (schema 13)

`POST /api/v1/releases/{id}/enrichment/beatport/track-reviews` accepts only `candidateId` and the lookup's original Release `catalogVersion`. It fetches selected Release/first-100-track evidence through two broker calls and freezes the Release context, catalog Recording snapshots, per-track matches and writable fields. It returns 201, Location `/api/v1/enrichment-track-reviews/{id}`, original strong ETag and no-store. `GET` at that Location returns the frozen batch and any saved atomic outcome.

Only existing Release Recordings can match. Accepted Beatport Recording identities take precedence; otherwise valid exact ISRC, exact title/nonblank mix and complete primary Artist-name agreement are required. Available contradictory Artist evidence, title/mix/ISRC and accepted-provider-ID conflicts prevent confidence. Duplicate provider tracks, multiple possible Recordings or multiple tracks targeting one Recording are ambiguous and have no writable review. Unmatched tracks are retained, not admitted or linked. At most 100 catalog placements are supported; provider truncation is warned about. Each provider track retains its own metadata/evidence rather than inheriting Release BPM/key or genre.

`POST /api/v1/enrichment-track-reviews/{id}/apply` requires original `If-Match`, `selections` (1-100 distinct `{reviewId, fields, preferredGenre?}` intents for confident child reviews only), reason and confirmation. No client metadata, unknown/repeated nested fields or edition selectors are accepted. It rechecks Release context, selected Recording snapshots and primary Artist agreement, then shares the single-review field/identity/classification validation in one transaction. A failure rolls back all selected writes and all audits. Unselected Recording changes do not block an otherwise valid batch unless Release context changed.

Batch plus individual Recording audits use existing schema-13 immutable review/apply tables; no schema extension is needed. Child Recording reviews can be read but cannot be applied separately. Expiry is exactly 24 hours for unapplied batches; identical field-order-independent replay returns the saved outcome without provider calls, while changed intent conflicts. The GUI preselects missing scalar/list fields only; overwrites, preferred classification and provider identity acceptance remain explicit. No Release scalar writes, new Recordings, placement changes, purchase/ownership/media assertions or artwork transfers occur.

## Catalog backup operations

Database backup scopes now include `catalog` (default, preserving existing clients) and `scanner`. `GET /api/v1/backup-sources` returns typed scope names/configured flags without source paths. Listing, creation and download accept `?kind=scanner`; status uses the job ID and includes its kind. The server resolves the inventory path through `CatalogApi:ScannerDatabasePath` or `TRACKSTASH_SCAN_DATABASE_PATH`. Missing configuration returns `409 scanner_not_configured`, unknown types return `400 invalid_backup_kind`, and path-bearing request bodies remain rejected. Both scopes share the bounded worker and root lease; archives/retention are isolated by type and source. No media-copy or restore-over-live endpoint is added.

The authenticated loopback API exposes `GET /api/v1/backups`, `POST /api/v1/backup-jobs` (empty body, 202 with Location), `GET /api/v1/backup-jobs/{id}`, and `GET /api/v1/backups/{id}/download` (verified streamed ZIP attachment). Backup destination is server-configured, not accepted from browser input. Jobs use the shared native service and continue independently of the initiating HTTP request; process-local job progress resets on restart but filesystem ZIPs remain discoverable. Concurrent operations return busy failures; missing resources return 404. See [catalog backups](catalog-backups.md) for archive format, newest-10 retention, download/restore boundaries and CLI operations.

Status: shared label foundation, reviewed pairwise label merges, loopback-only HTTP host, and React-admin label GUI implemented with OpenAPI, integration tests, and browser tests. PowerShell HTTP client remains planned.

## Purpose and Scope

### Read-only canonical Artists

`GET /api/v1/artists` accepts `q` (literal case-insensitive name/sort-name/alias substring, up to 200 characters), `initial` (one A-Z letter, case-insensitive, or `#` for other initials), optional canonical `labelId`, optional `role` (`primary`/`remixer`), `page` and `pageSize` (1-100). The initial filters canonical names using their normalized initial, and combines with the other filters. Stable name/ID ordering preserves same-name identities as separate results. Label context is derived from release, placement and Recording credits on linked releases; it does not establish a signing or ownership relationship. Each result includes kind, identity status and distinct credited roles in that context.

`GET /api/v1/artists/{id}` returns safe name/sort-name, kind, identity status, aliases and provider identities with the aggregate ETag; arbitrary payloads are excluded. `GET /api/v1/artists/{id}/releases` pages appearances grouped by release/role/credit scope/credited spelling (not one row per repeated track). `GET /api/v1/artists/{id}/tracks` pages explicit placement and Recording credits, retaining repeated placements and unplaced Recordings (nullable release/placement IDs). Both accept only `page`/`pageSize`. Release-level credits are not fabricated as Recording or placement credits.

These browsing routes are read-only, authentication/origin protected, cancellable and no-store. Unknown/repeated query fields or invalid bounds return 400; missing Artist detail/credits returns 404. Schema 9+ is required; schema 8 returns `409 artist_schema_required` without migration while Label/inspector routes remain usable. Identity editing, split/merge and private purchase endpoints remain out of scope.

### Tracks and Recordings

A **Recording** is one piece of audio (title, mix, ISRC, credits). A **track** is
a Recording placed on a release (`release_recording`); the same Recording can be
a track on several releases. Media files are separate copies and are not linked yet.

`GET /api/v1/tracks` is the single track query behind every GUI track list.
Filters combine: `releaseId`, `labelId` (any release-label link), `artistId`
with optional `role` (`primary`/`remixer`; placement or Recording credit), and
`recordingId`. `q` splits on whitespace (up to 8 words); every word must match
the title, mix, exact ISRC, release title or a credited Artist/credit name.
`sort` is `date` (publish date, falling back to new-release date; default, newest
first), `title`, `artist` (first primary credit), `release`, or `order` (display
order; default with `releaseId`, which it requires); `order=asc|desc` overrides
the direction. `groupBy=recording` returns one row per Recording represented by
its newest release, with `releaseCount`. Unplaced Recordings are rows with null
placement/release fields. Rows include labels, the preferred cover asset ID
(schema 11+), placement and Recording credits, provider identities, and, when
filtered by Artist, that Artist's credit evidence. `page`/`pageSize` (1-100);
unknown, repeated or invalid fields return 400; a missing filter entity returns
404 (`release_not_found`, `label_not_found`, `artist_not_found`,
`recording_not_found`); schema below 9 returns 409 `track_schema_required`.

`GET /api/v1/recordings/{id}` returns title, mix, ISRC, duration, credits,
provider identities and release count with an ETag. Both routes are read-only and
no-store. The older `/releases/{id}/tracks` and `/artists/{id}/track-appearances`
routes remain for compatibility.

The Artist GUI uses additional grouped browsing routes:

- `GET /api/v1/artists/{id}/track-appearances`: one row per credited placement,
  combining Recording and placement credits; unplaced Recordings get one row
  with null release/placement IDs. Repeated placements remain distinct, even
  for the same Recording. Release-only credits never fabricate track credit.
- `GET /api/v1/artists/{id}/release-appearances`: one row per distinct Release,
  combining release, Recording and placement credit evidence.

Both accept only `page`/`pageSize`, require schema 9+, and count/group on the
server before pagination. Stable ordering uses release title/ID then placement
display order/ID or unplaced Recording ID. Same-title entities remain separate.
Each item includes IDs, title/mix, distinct `credits` (`role`, `scope`,
nullable `creditedName`), linked `labels` (`id`, `name`, `isPrimary`) and nullable
`coverAssetId`. Covers use only the preferred managed `cover`, with null on
schemas 9/10 and no arbitrary gallery/Label fallback. Label links indicate
release context, not Artist signing. Existing raw credit routes remain unchanged
for detailed inspection. No new migration is needed.

Grouped items also include `publishDate` and `newReleaseDate` from the existing
Release (null for unplaced Recordings), and full `contributors` using the same
Artist ID/name/credited spelling/role/position/identity-status shape as Release
credits. Track contributors combine explicit placement and Recording credits,
deduplicated by Artist ID/role/exact credited spelling, with placement first;
release-wide credits are never borrowed. Release-row contributors are only
release-level credits, independent of the viewed Artist's appearance evidence.
The GUI displays publish date, falling back to new-release date only when absent.
These read-only additions do not backfill data or change grouping/paging.

### Artist manual profile and artwork (schema 12)

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/artists/{id}/profile` | Artist-specific manual profile and aggregate ETag |
| PATCH | `/artists/{id}/profile` | Conditional full six-field profile replacement |
| GET | `/artists/{id}/artwork` | Ordered managed portrait/gallery and aggregate ETag |
| POST | `/artists/{id}/artwork` | Bounded multipart upload/replace; 201 with protected original Location |
| PATCH | `/artists/{id}/artwork` | Conditional full gallery replacement; order/caption/role/preference/detach |

Profile JSON requires all fields: nullable `biography` (12,000 characters), nullable
`biographySourceUrl` (HTTP(S), 2,048), `favourite` (boolean), nullable `notes`
(12,000), `reviewStatus` (`unreviewed`/`in_progress`/`reviewed`) and `links`
(at most 100 typed links, using Label link kinds/bounds/provenance rules).
Missing, unknown or repeated fields reject; links require `kind`, `url`, nullable
`title` and nullable `sourceUrl`. This PATCH is a complete profile replacement,
not a scalar merge-patch. It cannot edit name/kind/identity or Label-only fields.
Notes are private catalog data, not part of browsing detail or Featured content.
Incomplete request errors name the missing profile fields or link row/fields.
The biography pencil opens a two-field editor that retains the rest of the
loaded profile and its original ETag; saves still use the complete API contract.

Artist artwork shares Label multipart fields and image/rights limits, with roles
`portrait`/`image`. Gallery PATCH contains `items` of existing `id`, `assetId`,
`role`, nullable `caption`, `isPreferred`; omitted entries detach without deleting
assets. Only an explicitly preferred portrait appears in the header, with no
Label/Release fallback. Source attribution/rights are immutable on assets.

All routes are authenticated, origin-protected, cancellable and no-store.
Writes require the original strong `If-Match`: missing 428, stale 412
`stale_version`, missing Artist 404. Profile/gallery edits invalidate each
other's token and import reviews; no-op profile saves preserve the token/history.
Both store permanent before/after revisions, block unsafe deletion/legacy
replacement and participate in schema-12 catalog/artwork backups.
On schemas 9-11 profile/artwork returns `409 artist_profile_schema_required`;
browsing remains usable. The API never migrates automatically.
Profile fields do not change `catalog-text-v1` or enqueue text jobs; private notes
remain excluded and reimport preserves manual profile/artwork. There is no
biography scraping, Artist artwork provider lookup or automatic enrichment.

### Read-only canonical Releases

`GET /api/v1/releases` accepts `q` (literal case-insensitive title/catalog-number substring, up to 200 characters), optional canonical `labelId`, `page` and `pageSize` (1-100). Results are ordered by title case-insensitively then canonical ID, and include primary/display label and placement count. Filtering uses all release-label links, not only the displayed primary label. `GET /api/v1/releases/{id}` returns safe metadata, labels, release credits and provider identities with an ETag; `GET /api/v1/releases/{id}/tracks` pages placements in display order with listing credits and distinct source/official numbering. Unknown/repeated query fields return 400; missing release detail/tracks return 404. All routes use existing authentication/origin protection, cancellation and no-store responses. Raw payloads, private data and media locations are excluded.

Browsing requires schema 9+ and returns `409 release_schema_required` on schema 8 without migrating it. Existing label/inspector routes retain their schema 8 compatibility. Release metadata editing, Artist/Recording editors, purchase ownership and media/NAS assertions remain outside this browsing slice.

Release track responses additionally expose `recordingCredits` from the canonical Recording. Existing `credits` remain placement/listing-only; release-wide credits are not propagated into either array. This additive schema-9+ projection preserves provenance while letting clients condense matching Artist ID/role/exact credited spelling for display. Response paging/order and stored source/official numbering are unchanged.

### Managed Release artwork and provider candidates (schema 11)

Release list summaries additionally include `primaryArtists` (ordered release-level `primary` credits only, using the same safe credit DTO as detail) and nullable `coverAssetId` (only the explicitly preferred `cover`). Clients fetch managed thumbnails through the existing protected asset route; no remote URLs or image bytes are embedded in the listing. Schema 9/10 returns null cover IDs without requiring artwork migration. Label-scoped GUI lists replace the Label column with these primary credits.

All routes are bearer/origin protected, cancellable and no-store. Release artwork uses the Release aggregate ETag. Artwork on schema 9/10 returns `409 release_artwork_unavailable` without upgrading the database.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/releases/{id}/artwork` | Ordered managed gallery and ETag |
| POST | `/releases/{id}/artwork` | Bounded multipart upload/replace; 201 with protected original Location |
| PATCH | `/releases/{id}/artwork` | Conditional full replacement of existing entries; order/caption/role/preference/detach |
| GET | `/releases/{id}/artwork-candidates` | Deliberate lookup through configured provider adapters; no artwork writes |
| POST | `/releases/{id}/artwork-candidates/attach` | Explicit conditional candidate attachment; 201 with protected original Location |

Multipart fields match Label artwork (`file`, `usageRights`, optional `sourceUrl`, `attribution`, `caption`, `replaceEntryId`, `role`, `isPreferred`), except roles are `cover`/`image`. Gallery PATCH accepts only `items` with existing `id`, `assetId`, `role`, nullable `caption`, `isPreferred`; unknown/repeated fields reject. Upload and attachment preserve old assets and immutable history. JPEG/PNG limits and protected `/artwork-assets/{id}/original` and `/thumbnail` serving are shared.

Attachment JSON requires `provider`, `candidateId`, `revision`, `usageRights`, `confirmed: true` and original `If-Match`; arbitrary image URLs are not accepted. Candidate/revision must still belong to that Release in a refreshed adapter lookup. A stale Release yields 412 without reading provider image bytes; changed/missing candidates yield 409 and require deliberate lookup again. Asset provenance stores source/attribution/rights; permanent gallery history additionally retains provider/candidate/revision identity.

No live adapters are registered. Candidate lookup currently returns empty `providers`/`items`, explicitly explained by the GUI. The adapter contract is a foundation for separately approved Beatport, MusicBrainz/Cover Art Archive, Discogs, etc.; there is no automatic refresh/download, remote-image rendering, Label-logo fallback or Recording inheritance. See [shared artwork design](../../trackstash-core/docs/artwork-design.md).

Provide a provider-independent HTTP interface to Trackstash's canonical music catalog. Start with labels, then expand without changing identity semantics or requiring clients to know the database backend.

Primary clients:

- React-admin web application for interactive maintenance and review.
- PowerShell HTTP client for interactive CLI access, automation, and pipelines.
- Future integrations using the same documented API.

Borrow useful music-resource and discovery conventions from Beatport, not its proprietary contract or provider-specific identity assumptions. Trackstash GUIDs remain canonical; Beatport and other source IDs remain external references.

Catalog includes music not owned locally. File scanning, admission, copying, backup, transcoding, and tag writeback remain Library responsibilities and are not introduced as catalog CRUD operations.

## Placement and Ownership

Keep the initial host inside this module:

```text
src/
  TrackStash.Catalog/               Existing CLI
  TrackStash.Catalog.Application/   Shared label use cases
  TrackStash.Catalog.Api/           ASP.NET Core HTTP host
  TrackStash.Catalog.Admin/         React-admin label GUI (Vite/TypeScript)
TrackStash.Catalog.Client/          Proposed PowerShell HTTP client
```

Extract shared application workflows incrementally; do not restructure unrelated code just to add a host.

```text
React-admin -> HTTP API -----------+
PowerShell client -> HTTP API ----+-> catalog application services
Existing local .NET CLI ----------+           |
                                  core domain/storage contracts
                                             |
                                  configured storage adapter
```

- Core owns shared models, normalization/identity rules, storage contracts, and adapters.
- Catalog application services own use cases and transaction orchestration.
- API owns routing, DTOs, authentication/authorization, HTTP concurrency, and error mapping.
- UI and PowerShell own presentation and transport adaptation, not matching or storage rules.
- CLI and API call shared services; neither launches the other.
- SQLite is a development adapter. No SQL, database paths, physical table names, or SQLite-specific semantics belong in public resource contracts.
- The server selects/configures its catalog; clients must not supply arbitrary database paths. Multi-catalog selection is a later explicit authorization/design decision.

## Label Resource

Use `/api/v1` as the initial route prefix. Proposed label representation:

```json
{
  "id": "564a50ecfffd44b1ace563a8321c5168",
  "name": "Mango Alley",
  "sortName": "Mango Alley",
  "version": "opaque-storage-version",
  "createdUtc": "2026-11-03T06:00:00Z",
  "updatedUtc": "2026-11-03T06:00:00Z",
  "aliases": [],
  "externalReferences": [],
  "profile": {
    "description": null, "countryCode": null, "city": null, "foundedYear": null,
    "lifecycleStatus": "unknown", "notes": null, "favourite": false,
    "reviewStatus": "unreviewed", "links": []
  }
}
```

- `id` is assigned by the server, immutable, and independent of name/provider.
- New IDs use the canonical generator's lowercase 32-character GUID form. Existing IDs (including legacy strings or hyphenated GUIDs) are addressed and returned verbatim, not rewritten.
- Normalization and timestamps are server-owned. Use `EntityNameNormalizer`, not client-specific normalization. Normalized names are query filters, not editable fields or detail-response properties.
- Expose explicit response/request DTOs rather than serializing storage models directly.
- Name similarity is a review signal, not an automatic merge. Identical names may represent distinct provider identities.
- Aliases, external references, and relationships have dedicated resource operations; updating a name must not implicitly replace these collections.
- Arbitrary provider payloads should not be editable as ordinary label fields. Expose bounded provenance views separately when needed.

## Proposed Operations and Delivery Order

### First vertical slice (HTTP and GUI implemented; PowerShell pending)

| Method | Route | Intent |
| --- | --- | --- |
| GET | `/labels` | Search/filter/sort/paginate labels |
| POST | `/labels` | Create label with server-assigned GUID |
| GET | `/labels/{id}` | Read label |
| PATCH | `/labels/{id}` | Update name/sort name and/or replace editable profile |
| GET | `/labels/{id}/aliases` | Read aliases |
| GET | `/labels/{id}/external-references` | Inspect provider links |

The initial slice is complete when the same label can be listed, inspected, created, and edited through both the web UI and PowerShell, with persistent IDs and concurrency/error behavior tested.

### Subsequent label workflows

- Add/remove aliases, with original text retained and server-generated comparison keys.
- Maintain provider references with provenance and duplicate-link conflict checks.
- Reviewed imprint/distributor relationship read/edit/removal is implemented below.
- Preview deletion dependencies and delete through existing shared safe-delete/tombstone services.
- Reviewed pairwise merges with retired-ID redirects are implemented below; automatic/bulk deduplication remains excluded.

Do not expose unsupported placeholder endpoints as successful operations. Alias/reference mutation routes remain to be settled; relationship routes use permanent server-generated edge IDs.

### Manual Label Profiles

SQLite migration 5 adds manual metadata and a future enrichment foundation; the current API requires version 8 for label groups and never auto-migrates. `GET /labels/{id}` always includes a profile, with empty defaults for labels not yet curated. Lightweight list items remain unchanged. Creation remains name/sort-name only: create first, then edit.

`PATCH /labels/{id}` accepts optional `profile` alongside name/sortName, using the same original ETag and atomic transaction. Omission preserves all metadata; a supplied profile is a **complete nested replacement**, not a recursive merge. Send all nine fields shown above. Null profile, missing fields, unknown/wrong-case/duplicate properties, and invalid types return `400 validation_failed`. Nullable text/year clears with null; `links: []` clears links.

Limits: description/notes 12,000 characters each, city 200, country two uppercase letters (format only), founded integer year 1–9999, lifecycle `unknown|active|inactive|closed`, review `unreviewed|in_progress|reviewed`, favourite boolean. At most 100 exact-URL-unique links, each with all four keys: `kind`, `url`, nullable `title`, nullable `sourceUrl`. Kinds are `official|bandcamp|discogs|musicbrainz|resident_advisor|beatport|social|other`; title limit 200; URLs limit 2,048 and must be absolute HTTP(S), without embedded credentials. The existing **16 KiB total request limit still applies**, so individual maxima are not simultaneously usable. Invalid input is rejected without partial scalar/profile/history writes.

Every successful explicit profile save records immutable before/after JSON and original label ID. Actor `manual` identifies the entry method, not a human authenticated by the shared bearer key. History is local storage only, not a public endpoint/UI yet. Legacy CLI imports/upserts and name-only patches preserve profile metadata.

Merge previews show the combined profile. Compatible/equal scalar fields coalesce, unknown/unreviewed are treated as unset, favourites OR, and links union by exact URL. Conflicting nonempty fields/link metadata or a union exceeding the link limit block apply until reconciled by conditional edits. Histories and source observations transfer with original IDs intact; profile/link/evidence changes invalidate outstanding reviews. Artwork and relationship transfer are supported below; metadata-bearing labels cannot yet be safely deleted.

Migration 5 also prepares source observations with provenance/licence/retention/review status, local artwork BLOBs with source/attribution/rights, and distinct-label `imprint_of`/`distributed_by` relationships with source/notes. Observations remain **schema only**; artwork upload/serving and reviewed relationships are implemented below. No automated source scraping/fetching, enrichment module, or label embedding generation is included. Web links are manually managed navigation/evidence, not verified foreign identities. A future pluggable enrichment module should submit reviewable observations rather than directly overwrite accepted profile fields.

### Shared Artwork: Label Slice Implemented

The [shared artwork design](../../trackstash-core/docs/artwork-design.md) specifies shared assets, managed files outside Git, provenance, migration and retention. Migration 6 implements labels as the first consumer. Artists are next after Labels are complete; Releases follow label/artist workflows. Recording fallback remains future work: explicit override, current associated release context, deliberate preferred release when no context exists, then explicit missing/ambiguous result. Do not copy inherited images or choose the first release arbitrarily.

| Method | Route | Contract |
| --- | --- | --- |
| GET | `/labels/{id}/artwork` | Ordered metadata gallery and aggregate ETag; retired read redirects 308 |
| POST | `/labels/{id}/artwork` | Multipart upload; If-Match required; 201 + new asset original-content Location and gallery ETag |
| PATCH | `/labels/{id}/artwork` | JSON `{ "items": [...] }` full ordered replacement of existing associations; If-Match required |
| GET | `/artwork-assets/{assetId}/original` | Protected verified original image bytes |
| GET | `/artwork-assets/{assetId}/thumbnail` | Protected JPEG thumbnail, at most 512 pixels |

Multipart requires exactly one `file` and mandatory nonblank `usageRights`; optional `role` (`logo|image`, default image), `caption`, `sourceUrl`, `attribution`, `isPreferred` (`true|false`, default false), and `replaceEntryId` (atomic replacement in the same position). Unknown/repeated fields are rejected. JPEG/PNG only, static, at most 10 MiB, 25 megapixels, 16384 pixels per side. Actual content is decoded, not trusted from the filename/MIME header. Total multipart envelope is bounded to 10 MiB + 64 KiB on this route only; ordinary JSON keeps its 16 KiB limit, including gallery edits.

Each replacement item requires exactly `id`, `assetId`, `role`, nullable `caption`, and boolean `isPreferred`. Array order defines gallery order. Omission detaches an entry; `items: []` detaches all. Entries must belong to this gallery and keep their asset IDs; upload separately to append/replace. Limit 100 entries with at most one preferred. Optional metadata limits and storage configuration are in the shared design. Public responses omit storage paths, raw bytes and local hashes. Provenance is immutable per asset and original filenames are sanitized metadata only.

Gallery saves use the original label ETag: missing 428, stale 412, missing label 404, retired writes 409. All image reads/mutations require existing bearer/origin policy. The public static GUI exemption does not include artwork. Browser images use authenticated fetch/blob URLs rather than public links or query-string keys; responses use no-store/nosniff headers. Missing/damaged/unsupported stored content returns logged `409 artwork_unavailable`; unknown assets return 404. Original bytes, including embedded metadata, are retained; thumbnails apply orientation and remove metadata.

Every successful gallery mutation records permanent before/after associations. Detaching/replacing retains the previous assets and history. Source/rights remain distinct across uploads even for identical bytes. Files are staged before the SQL commit and cleaned up on ordinary failure; process crashes can leave unreferenced directories, with reconciliation deferred. Back up the configured managed root and database together; database-only backups are insufficient.

Merge previews include ordered `artwork` associations, shown as protected images in the UI. Survivor artwork stays first, retired artwork is appended, survivor preference wins (otherwise retired preference carries forward), and all asset provenance/history is retained. Over-100 combined galleries block apply. Association/asset/revision state joins the merge digest/audit; edits invalidate reviews. Safe deletion remains blocked until complete snapshot/restore semantics exist. See [staged TODOs](../TODO.md#shared-artwork-infrastructure) for coordinated backup/restore and future entity consumers.

### Reviewed Label Merge Design

Status: **first increment implemented** through core contracts, SQLite migration 4, catalog application services, authenticated preview/apply routes, and a React-admin review dialog. Migration and live merges remain separate operator actions; automated tests use temporary catalogs. This section records the agreed design and concrete initial policy.

#### Identity and Scope

A canonical entity can have multiple references to the same provider. Current `label_external_ref` has primary key `(label_id, source, external_id)`, so combining two Beatport IDs on one label does **not** require additional foreign-key columns. Artist, release, and recording external-reference tables use the same pattern. New persistence is needed for retirement, audit, and reviewed operations, not for multiple provider IDs.

Start with a **pairwise, explicitly reviewed label merge**. The operator chooses a survivor and a label to retire. Keep the survivor's ID, name, sort name, and creation time; preserve the retired name as an alias. Choosing a different display name is a separate conditional edit, followed by a fresh preview. Do not guess equivalence from matching names, normalization, embeddings, or provider names.

For Univack, a preview can combine the existing labels' known Beatport references. A third provider identity must be independently verified and attached through a future reviewed reference workflow; merge must not invent or fetch an unconfirmed third ID.

This increment excludes automatic deduplication, multi-selection/bulk merges, undo/unmerge, provider-reference editing, artist/release/recording merge endpoints, and media tag/file changes. Supported relationship transfer is described below; unknown dependencies still block apply.

#### Preview and Confirmation

1. From label detail, choose **Merge duplicate into this label** and select the other active label through paged name/provider search. Show both IDs prominently; allow switching the survivor by requesting a new preview.
2. Display survivor fields, retired fields, combined aliases/provider IDs, release links to move/coalesce, warnings, blockers, and the proposed retired-ID redirect. Show same-provider references as a list, never a single-ID field.
3. Require a nonblank reason and explicit confirmation of the survivor/retired direction. The initial local bearer key identifies a shared local credential, not an individual human: audit should record a local credential principal, plus optional operator-supplied attribution marked as unverified. Never store the key.
4. A preview does not mutate catalog identities/links. It persists an immutable review with a 15-minute expiry, a server-assigned operation ID, input IDs/versions, dependency digest, deterministic public plan, and a plan format version incorporated into the state digest. Preview storage must not copy secrets into public responses.
5. Apply accepts that operation ID and the reason, not a client-supplied arbitrary merge plan. Check both versions and recompute the dependency digest and plan inside the write transaction. A changed or expired preview requires a new review, not automatic token refresh.
6. On success, navigate to survivor detail, invalidate both label caches and list totals, and show the retained provider IDs. On stale/conflict failure, preserve the reason and show that no merge occurred; do not silently retry.

Persisting the operation identity also gives apply safe retry semantics: a repeated request for an already-applied operation returns the recorded outcome without moving rows or writing another audit record. It does not reapply the merge even if the survivor has since changed. Return the original operation outcome and its audit ID, not a stale representation advertised as current label detail; clients fetch the survivor afresh.

#### Deterministic Transfer Rules

| Data | Proposed behavior |
| --- | --- |
| Survivor scalar fields | Keep existing values; recompute normalization from survivor name and refresh aggregate version/update time |
| Retired scalar fields and payload | Preserve in full before-state audit snapshot, not by overwriting survivor payload |
| Names and aliases | Add retired canonical name as a non-primary alias if not already present; union aliases by exact value (the current key), retain differently spelled variants, and recompute comparison keys with the shared normalizer |
| Alias primary flags | Survivor's explicit primary choice wins; transferred aliases are non-primary. Existing multiple-primary anomalies block until reviewed |
| Distinct provider references | Move every `(source, external_id)` to survivor, retaining last-seen time and payload. Multiple IDs from Beatport are valid |
| Duplicate provider reference | Coalesce identical keys; keep latest non-null last-seen observation. Identical/non-conflicting payloads coalesce; two different non-null payloads block the first increment rather than discard evidence |
| Reference primary flags | Interpret as preferred link per provider, not a uniqueness constraint on provider membership. Retain the survivor's choice; if none exists, retain a single retired primary. Multiple ambiguous primaries block |
| Release links | Move links referencing retired ID. If both labels link the same release, combine `is_primary` with OR; keep equal roles or the sole non-null role. Different non-null roles block because the current composite key cannot retain both |
| Existing redirects into either participant | Resolve them to the new survivor, preserving original retirement/audit history and preventing cycles |
| Derived label embeddings/work items | Invalidate/delete or supersede retired derived entries and invalidate survivor embeddings for regeneration through the existing queue contracts. Do not relabel old vectors as newly computed evidence |
| Unsupported dependencies | Block with public domain names/counts; never cascade-delete unknown relationships, images, or links |

Same `(source, external_id)` attached to a **third active label** is an identity conflict: block and present the third label for review. Different external IDs from the same provider do not conflict. Do not silently introduce a global unique-provider constraint during migration while unresolved duplicates may exist.

Every coalescing decision and original row must remain recoverable in the audit snapshot, including alias flags, payload observations, release roles/flags, original timestamps, and derived-data disposition. Audit preservation is not an implemented undo capability.

#### Persistence and Provider Boundary

Label-specific core contracts expose identity resolution (active/retired/missing), merge preview/apply results, and adapter operations to inspect dependencies and apply a plan transactionally. Catalog owns orchestration/review policy and transport projection. SQL, physical table names, serialization of audit rows, and lock strategy stay in storage adapters. Do not add a generic merge engine until another entity's rules justify it.

Explicit SQLite migration 4 adds:

- A retired-label mapping keyed by retired ID, pointing to an active survivor, with retirement time and merge audit ID. Retired IDs cannot also be active label IDs. Enforce this for ordinary inserts/upserts and restore as well as merge.
- A durable review/operation record with expiry, input IDs and versions, dependency digest, plan format version, status, and applied audit/outcome reference. Enforce single apply and preserve applied outcomes for retry; expired unused previews may be cleaned up separately.
- Append-only merge audit records with merge ID, participant IDs, UTC time, reason, principal/attribution, full relational before-state snapshots, after-state/transfer decisions, and affected release identities. Preserve provider payloads in restricted storage, not general HTTP responses.
- Adapter mechanisms to invalidate label versions when merge-relevant release links change, or equivalent dependency compare-and-lock support. Existing label/alias/reference version triggers alone do **not** cover release-link changes.

Snapshots must be built from actual relational state, not the existing deletion service's `source_payload_json` tombstone shortcut. Do not route merge through ordinary delete/restore. The source label is retired only after all supported dependencies are transferred; any failure rolls back identity rows, links, derived-data changes, redirects, operation status, and audit together.

Migration 4 preserves existing canonical IDs and references and never automatically merges a same-name group. The current API requires migration 6 for profiles/artwork and refuses older schemas without migrating them. Back up and migrate the live canonical catalog only with separate approval. Scanner storage is out of scope.

SQLite uses immediate unit-of-work transactions to exclude concurrent writers throughout inspect/apply, plus a dependency digest and apply savepoint. Raw before-state snapshots include both labels, aliases, references, release links, incoming redirects, embedding documents/vectors, and work items. Unknown incoming foreign-key dependencies with rows block apply; processing embedding jobs also block to avoid racing a leased worker. Known label embedding models are queued for forced survivor regeneration after invalidation.

Unused/expired reviews and applied operation outcomes are retained in this increment; no cleanup job is installed. Audits and retired IDs are permanent and have database delete/update guards. Full audit snapshots are restricted to local database administration, not exposed by HTTP; protect database/backup access accordingly. There is no separate per-user audit permission model while using the shared local key.

#### Concurrency and Retired IDs

Apply must validate the survivor and retired label versions **and** the complete affected dependency set under a transaction/locking strategy that excludes conflicting writers until commit. A digest check outside the write transaction is insufficient. Version equality alone is also insufficient: release-link changes and newly introduced third-party provider conflicts must be rechecked. Include incoming redirects and derived work in the inspected dependency plan where relevant.

Retired IDs remain resolvable indefinitely. Proposed read behavior:

- Exact GET for a retired label (and its child inspection routes) returns `308 Permanent Redirect` to the corresponding survivor route. Collapse chains to an active target; audit history retains intermediate merges.
- List/search returns active identities only; retained aliases and provider IDs make the survivor discoverable.
- PATCH, delete, merge selection, or restore addressed to a retired ID returns `409 label_retired` with `canonicalId` and a survivor URI. Writes must never follow a redirect implicitly.
- Application/storage identity resolution returns retirement information explicitly; callers choose read resolution or write rejection. API handlers do not infer it from missing rows.

Prevent resurrection across **all** existing writers before shipping:

- Provider-ID imports resolve transferred references to the survivor.
- Explicit retired IDs in YAML/import artifacts or release-link selectors produce an actionable conflict; do not silently edit the survivor under an old identity or recreate a label.
- Low-level create/upsert and restore must reject retired-ID reuse, including legacy callers. Release writers must reject or explicitly resolve retired links; they cannot insert a fresh reference to a nonexistent active row.
- Same-name creation remains allowed because name equality is not identity. Merge does not authorize name-based deduplication of future records.
- Keep any survivor with incoming retired IDs from ordinary deletion until a lifecycle policy preserves resolution. Existing deletion commands must enforce this, not just HTTP routes.

If that survivor is later merged again, retarget incoming mappings atomically to the new active survivor. Reject self-merge, retired participants, cycles, and concurrent/reversed merges. No mutation should revive an intermediate ID.

#### Implemented Merge HTTP Surface

All routes retain existing bearer/origin protection and Problem Details conventions:

| Method and route | Contract |
| --- | --- |
| `POST /api/v1/labels/{survivorId}/merge-previews` | JSON `{ "retiredLabelId": "..." }`; 201 with Location and review DTO containing both label summaries, expected versions, expiry, impact, warnings/blockers, and review ETag |
| `GET /api/v1/label-merge-previews/{operationId}` | 200 review DTO with ETag; no raw snapshots/provider payloads |
| `POST /api/v1/label-merge-previews/{operationId}/apply` | JSON `{ "reason": "Confirmed same label", "operator": "optional unverified attribution" }` and `If-Match` review ETag; 200 outcome with operation/audit IDs and canonical survivor URI |

`If-Match` here protects the immutable reviewed plan; apply also validates live participant versions/dependencies. Missing precondition -> 428; stale tag or changed reviewed state -> 412; expired preview -> 410; missing resource -> 404; invalid body/self-merge -> 400; blocked plan/retired participant/conflicting replay -> 409. Add documented codes such as `merge_preview_expired`, `merge_state_changed`, `merge_blocked`, and `label_retired`.

An identical retry after success returns the saved outcome even though versions necessarily changed during merge, including after review expiry. A replay with a different reason/operator/principal returns 409; a mismatched review ETag returns 412. Distinguish an unapplied stale preview from a completed operation before validating current participant state. Expose operation outcome/audit metadata without exposing full audit snapshots; read DTOs must not leak payloads or credentials. GET of an expired, unapplied review returns 410; an applied review remains readable.

The GUI's label-detail action offers paged name/provider candidate search, preview, switch-survivor, reason, optional unverified operator attribution, and explicit direction confirmation. Refresh/switch requires confirmation again. Cancel never changes label data, and stale apply does not silently retry. Local YAML/CSV writes and dry runs reject explicit retired label IDs, including release-link selectors; transferred provider references resolve to the survivor. Local YAML `get-entity` reports the retired identity and canonical ID explicitly rather than exporting a misleading missing entity. No new merge CLI command is included.

#### Acceptance Gates and Expansion

Implemented tests cover the following acceptance gates:

- Same-name labels with distinct Beatport IDs merge into one active GUID retaining all known provider IDs; unrelated same-name labels remain separate without explicit selection.
- Alias spelling/primary rules, payload conflicts, provider primary choices, third-party reference conflicts, and release-link coalescing/blockers match the preview.
- Changes to either participant, release links, redirects, or relevant third-party references invalidate/reject the reviewed plan; competing applies cannot both succeed.
- Failure injection rolls back every transfer/audit/redirect and leaves both labels usable. Double submission/response loss replays the one saved result.
- Retired reads resolve, retired writes/restore/import/upsert cannot resurrect IDs, chained merges remain acyclic, and survivor deletion is blocked where necessary.
- Full snapshots contain original relational data even when provider payload is null or unrelated to the stored entity.
- Migration is data-preserving/idempotent; storage, application, HTTP/OpenAPI, existing CLI/import/delete, and browser preview/confirm/cancel/error tests pass against temporary catalogs.

Artists, releases, and recordings should reuse the identity/reference/retirement principles, not blindly reuse label transfer rules. Artist credits/relationships, release placements/dates, and recording media associations/matches/fingerprints require separate dependency and conflict policies. Multiple Beatport track IDs can identify one recording; remasters remain separate recordings under the agreed policy.

### Reviewed Label Relationships

Relationships connect **distinct identities**; aliases and merges describe the same identity. Store only child-to-parent `imprint_of` and represented-label-to-distributor `distributed_by`. Multiple parents/distributors are allowed. The GUI derives **Imprint** and **Distributes** inverse views without redundant rows. Self-links, duplicate `(from,to,type)` edges and imprint cycles are rejected; distribution is not an ownership hierarchy and may contain cycles. Dates, territory, confidence and separate review-status fields are not supported in this increment.

| Method | Route | Contract |
| --- | --- | --- |
| GET | `/labels/{id}/relationships` | `{labelId,items}` with both incoming/outgoing edges, source/evidence/notes/date and named endpoint identities/versions; aggregate ETag |
| PATCH | `/labels/{id}/relationships` | JSON `{items:[...]}` replaces **only outgoing** edges under original `If-Match`; `items:[]` removes outgoing edges, never incoming |
| PATCH | `/labels/{id}/relationship-edges` | Creates/edits/removes one edge from either endpoint with original viewed-label `If-Match`, related `targetVersion` and `incoming` direction; preserves unrelated edges |

Each input has nullable `id`, `toLabelId`, `type`, mandatory nonblank `source` (200 characters), nullable `sourceUrl` (HTTP(S), 2,048 characters, no embedded credentials), nullable `notes` (2,000 characters), and mandatory `targetVersion` from the last read/search of that related label. Null/omitted ID creates a server-assigned edge; existing IDs must belong to this origin. IDs and original creation timestamps survive metadata edits. At most **100 outgoing** edges are supported, still subject to the **16 KiB total JSON request cap** (413). Unknown/duplicate fields, invalid types, missing targets and graph violations return 400 without changes. Missing owner returns 404; missing precondition 428; changed owner or target returns 412 `relationship_state_changed`; retired reads redirect 308 and writes reject 409.

Both endpoint aggregate versions change transactionally for edge mutations, invalidating profile/artwork edits and merge reviews. The GUI requires explicit confirmation, retains the original ETag, and never retries a stale write. Reload discards unsaved changes and requires fresh confirmation. Incoming edges can be edited at their origin or through **Manage child imprints / incoming relationships** from the parent/distributor page. The single-edge request includes nullable `id`, `relatedLabelId`, `incoming`, `type`, `source`, nullable `sourceUrl`/`notes`, `targetVersion` and `remove`; an existing ID must belong to those exact endpoints. `incoming=true` stores related→viewed, not reciprocal rows. No automatic evidence fetching occurs.

Forward migration **7** preserves existing edges/tokens, records a baseline snapshot for every existing edge, and adds permanent immutable before/after relationship history plus database-level imprint-cycle guards. A pre-existing imprint cycle explicitly fails and rolls back migration 7, rather than rewriting the graph. Conditional writes and merges use savepoints so a caught failure cannot leave partial edges/history/versions. Metadata edits currently record delete/insert snapshots of the same stable edge ID; SQL updates record update snapshots. History retains original IDs through merges and is included in catalog ZIP backups, not exposed by a public history endpoint.

Merge preview plan format 5 shows resulting incident edges in both directions and includes the group memberships below. Survivor-owned edges win deterministic identity/timestamp preference; identical typed edges coalesce **only if source, evidence URL and notes match exactly**. Conflicting provenance, resulting self-links, imprint cycles or more than 100 outgoing edges block apply until reconciled. The reviewed hash covers the full relationship graph, so even distant graph edits require a fresh review. Apply transfers edges, records history/audit and updates third-label tokens atomically; it never silently drops a self-link or conflicting evidence.

See core's [implemented relationship contracts](../../trackstash-core/docs/label-schema.md) and the [HTTP examples](../src/TrackStash.Catalog.Api/TrackStash.Catalog.Api.http).

### Label Groups and Families

The [implemented group contract](label-groups-design.md) separates family/brand groups from organisation groups with flat label memberships. Migration **8** adds empty group/membership tables and append-only histories; no inferred Anjuna or other memberships are inserted. Membership is affiliation, not an imprint, legal ownership or distribution claim.

- `GET/POST /label-groups`, `GET/PATCH /label-groups/{id}`: paged name/kind search, creation and conditional scalar edits; group kind/identity is immutable.
- `GET /label-groups/{id}/members`, `GET /labels/{id}/group-memberships`: default current membership, optional former/unknown/all, counts across all statuses and stable pages of at most 100. Group size itself is not capped at 100.
- `POST /label-group-memberships`, `GET/PATCH/DELETE /label-group-memberships/{id}`: create/edit the same record from either endpoint. Complete status/since/until/source/sourceUrl/notes and both original endpoint versions are required for create/edit. Edits/removal additionally require the membership's original `If-Match`. Duplicate pair returns 409 with Location; stale membership/label/group returns 412 `group_state_changed` without retry. Removal is correction-only and retains history; departure should be marked former.
- Partial dates preserve `YYYY`, `YYYY-MM` or `YYYY-MM-DD` precision. Impossible, definitely reversed/future dates and current memberships with an end date are rejected with safe validation messages. Status never changes with the clock. Former→current requires `confirmRejoin: true` after reviewing the latest period.
- `GET /labels/{id}/related-labels`: distinct labels sharing explicit imprint parents or current family/organisation memberships, deduplicated **before** pagination with all supporting reasons. Optional `kind=parent|family|organisation` filters reasons. No redundant sibling edges, inherited/transitive memberships or ownership inference.
- Merge plan format **5** covers relevant memberships and affected group state. Exact status/dates/source/URL/notes matches coalesce; conflicts block. A third member's edit invalidates the affected group's token and stales the review. Transfers, fresh endpoint tokens and permanent history/audit are atomic.

All routes use the existing bearer/origin policy and 16 KiB JSON cap (including bodies without Content-Length). Group scalar PATCH preserves omitted fields and clears nullable fields with null; membership writes are complete replacements. No group nesting, merge/deletion, aliases/provider identities/artwork, former-name history, temporal imprint qualifiers or automatic enrichment is included. Backup validation supports schemas 6/7/8; activation requires a verified backup and separately approved migration, never startup migration.

### Planned Reviewed Release Import

The [purchase-to-release import design](purchase-release-import-design.md) documents the next bounded workflow, grounded in raw Beatport cache inspection. The read-only corpus inspector now implements `GET /api/v1/purchase-release-candidates` (`q`, `page`, `pageSize`, `hideAdmitted=true|false`, `readyOnly=true|false`; items report `admittedReleaseIds` and `readiness` (`ready`, `incomplete_source` or `label_review`, with hydrated/manifest track counts, label candidate count and blocker codes), hiding admitted releases needs schema 9+ or returns 409 `admission_status_unavailable`, and `readyOnly` filters before paging) and `GET /api/v1/purchase-release-candidates/{releaseId}` (`page`, `pageSize`). Unknown/repeated query fields and invalid pagination/IDs return 400; non-corpus releases return 404; unavailable/unconfigured/unsupported sources return 503. Responses are authentication-protected and no-store. Pages are 1-based, pageSize is 1-100, search is a literal substring of the title or exact provider ID.

Inspection returns `source`, `labelCandidates` (up to 100 active matches) and `labelCandidateCount`. `source.sourceComplete` concerns cached manifest/payload/credit consistency only, not identity acceptance. `source.tracks` is paged; diagnostics and `bundleDigest` cover the entire source bundle in a consistent read snapshot. Reads do not fetch, migrate, import, or establish receipt/media ownership. Missing/null/malformed source objects produce an incomplete inspection with explicit blockers, not invented metadata.

On schema 10, `POST /api/v1/release-import-previews` creates an immutable complete-release review (201, Location, strong ETag). Body: `releaseId`, optional `basePreviewId`, optional one `decision` (`kind`, `providerId`, `action`, nullable `canonicalId`, optional `evidence`; blank or omitted records a standard reviewed-decision note). A changed decision creates a new plan and permanently supersedes the old one. `GET /api/v1/release-import-previews/{id}` reads the summary/outcome; `/identities` and `/tracks` page the frozen server-side plan (`page`, `pageSize`, 1-100). No raw provider/private payload is returned.

`POST /api/v1/release-import-previews/{id}/apply` requires the original `If-Match` and `confirmed: true`; `reason` is optional (blank or omitted records a fixed standard note, so replay without a reason is also identical). Apply rechecks source before the catalog transaction and all-writer candidate/catalog state inside it, committing the complete graph, references, provenance/audit/outcome and text-document/outbox work atomically. Identical replay returns the original outcome; changed reason conflicts. No-op reimport preserves curator metadata/manual order; changed existing graphs remain blocked pending reconciliation. Reviews expire after 15 minutes (410); superseded/blocked/conflicting reviews return 409; stale source/catalog returns 412; missing If-Match returns 428. Existing authentication/origin, no-store, bounded JSON and safe error handling apply. Import is separately gated (`409 import_schema_required`) so schema 8 inspection remains usable; neither endpoint migrates databases. See [implemented import boundaries](purchase-release-import-design.md#implemented-reviewed-import-migration-10-temporary-databases-only).

`GET /api/v1/purchase-release-admissions/ready` returns `{ releaseIds }` for corpus releases that are ready and not yet admitted (no query fields). `POST /api/v1/purchase-release-admissions` batch-admits with body `releaseIds` (1-25 distinct positive IDs), optional `dryRun` and `confirmed` booleans; unknown fields or wrong types return 400 `validation_failed`, and a real run without `confirmed: true` returns 400 `confirmation_required`. It returns 200 with `dryRun` and per-release `items` (`releaseId`, `title`, `status` = `admitted`, `would_admit`, `needs_review` or `failed`, `reasons`, `tracks`, `newArtists`, `unresolvedArtists`, `newRecordings`, `reusedRecordings`, `catalogReleaseId`). Releases are planned and applied one at a time through the reviewed import path, so one failure does not roll back others. A concurrent batch returns 409 `batch_in_progress`. Schema 10 and the configured purchase source are required, as for reviewed import. See [batch admission rules](purchase-release-import-design.md#implemented-reviewed-import-migration-10-temporary-databases-only).

Reviewed preview/apply routes remain **unavailable**. No scanner-media resolution or ownership inference is included; minimum Artist/Release/Recording and concurrency foundations must precede apply. See the [module configuration](../README.md#next-reviewed-purchase-to-release-import) for the server-defined scanner source; clients cannot supply database paths.

## Planned user identity before private purchase history

Future private purchase history and receipt-backed queues are gated by the [user identity design](user-identity-design.md): stable users, trusted authentication bindings, actor attribution and owner-scoped access. The current shared bearer key gates local access but does not establish a user principal. No user schema, login/session system or multi-user permissions are implemented by this design.

## List and Search Contract

Implemented request:

```http
GET /api/v1/labels?q=univack&page=1&pageSize=25&sort=name&order=asc
```

Implemented response:

```json
{
  "items": [],
  "total": 0,
  "page": 1,
  "pageSize": 25
}
```

- Default page size 25; maximum 100. Reject invalid pagination rather than silently reinterpret it.
- Return total matching count before pagination. Use deterministic sorting with ID as a tie-breaker; allowlist supported sort/filter fields.
- Initial search covers canonical names and aliases. Exact GUID/provider-reference lookup should use explicit filters, not depend on fuzzy search.
- Define comparison/search semantics at the service boundary so provider-specific collations do not silently change behavior.
- Keep ordinary search separate from similarity/duplicate-review ranking. Embeddings are optional candidate evidence, not identity authority.
- A React-admin data provider translates the public contract to `data`/`total`; do not bind public routes to framework-specific filter syntax.
- Extend filters additively. Consider cursor pagination later for large recording/file collections instead of assuming offset pagination is sufficient forever.

## Mutation, Concurrency, and Errors

- `POST` returns `201 Created`, `Location`, resource, and ETag. Reads return `200` and an opaque ETag.
- Updates use JSON Merge Patch (`application/merge-patch+json`) with an explicit editable-field allowlist. Omitted values remain unchanged; null clears nullable fields; name cannot be cleared.
- Require `If-Match` for updates/deletes and related aggregate mutations: missing precondition -> `428`; stale version -> `412`. Define an adapter-neutral persisted version with atomic compare-and-write; timestamps alone are not sufficient.
- Alias/reference/relationship changes invalidate affected aggregate versions consistently; relationship mutations invalidate both endpoint labels.
- Use `400` for invalid requests, `404` for missing resources, `409` for domain conflicts/deletion blockers, `401`/`403` for access failures.
- Errors use standard Problem Details (`application/problem+json`) with stable domain error codes, field errors where applicable, and a trace ID. Do not expose SQL, credentials, or stack traces.
- Return canonical IDs and explicit conflict evidence; never silently merge or redirect a write to another identity.
- Preserve reviewed decisions and provenance. Define mutation audit storage before offering bulk edits or merges; do not imply existing timestamps constitute a full audit log.
- Child changes and domain mutations are transactional. A preview is advisory; recheck constraints/version on apply.
- Retries must not create duplicate labels: define create idempotency before enabling automatic POST retries or bulk import.

## Host and Client Requirements

- Begin with local-only loopback binding and explicit development configuration; loopback alone is not a complete authorization policy.
- Select authentication and authorization before editable deployment, particularly LAN/remote access. Allowlist web origins; address CSRF if cookie authentication is chosen.
- API host must not automatically migrate production databases on startup. Migrations remain an explicit bootstrap/deployment operation.
- Generate OpenAPI from the implementation; cover request/response shapes, pagination, Problem Details, and ETag headers with contract tests.
- Keep schema/API version evolution additive where possible; breaking HTTP changes require a version/migration policy.

### Implemented Local HTTP Contract

[The API host](../src/TrackStash.Catalog.Api/CatalogApiHost.cs) uses .NET 8 minimal endpoints and the shared `ILabelService`. Only the composition root selects the SQLite adapter; handlers and request/response types do not access SQL or accept database paths. [Startup instructions](../README.md#running-the-api-locally) describe environment/user-secret configuration.

- The six first-slice routes above are implemented under `/api/v1`. Child collections are read-only arrays. Single-label detail/create/update returns `ETag`; POST also returns a relative `Location`. All responses use `Cache-Control: no-store`; conditional GET is not implemented.
- List query parameters are exactly `q`, `page`, `pageSize`, `sort`, `order`, `normalizedName`, `source`, and `externalId`. Unknown/repeated parameters and invalid values return 400. Sorting and matching follow the shared foundation below.
- Request property names are case-sensitive. Create accepts only `name` and optional `sortName`; patch also accepts a complete `profile` replacement and rejects empty patches. Unknown, duplicate, or wrongly typed properties are rejected. Bodies are JSON objects limited to 16 KiB. JSON uses standard numeric typing, not string-to-number coercion.
- `ETag` is the quoted Base64 encoding of the UTF-8 opaque storage version. Clients must treat the whole header as opaque. PATCH requires exactly one strong quoted `If-Match`; weak tags, wildcards, lists, and malformed/noncanonical encodings return 400. A valid but outdated token returns 412; a missing precondition returns 428. A missing resource with a valid precondition returns 404.
- Error responses use `application/problem+json` with `status`, `title`, `type`, `instance`, `code`, and `traceId`; validation errors include an `errors` field dictionary where a field can be identified. Stable codes include `validation_failed`, `invalid_json`, `unsupported_media_type`, `body_too_large`, `label_not_found`, `identity_conflict`, `precondition_required`, `stale_version`, `unauthorized`, `loopback_required`, `origin_not_allowed`, `http_error`, and `internal_error`. Unexpected exceptions are logged server-side and sanitized in responses.
- Protected API/OpenAPI routes require a configured bearer key, native administrator session, or opt-in trusted proxy identity. The session entry points and `/admin` shell and assets contain no catalog data or key. Key comparison uses fixed-time hash comparison. Keys must be at least 32 non-whitespace characters and belong in environment/user secrets, never committed configuration. The host does not issue/store keys.
- Kestrel binds loopback on port 5187 by default (`CatalogApi:Port` override). It rejects custom Kestrel endpoints, remote peers and non-loopback Host headers (`host_not_allowed`). In default mode browser Origin must exactly match the request's own origin or `CatalogApi:AllowedOrigins`; configured origins must be canonical HTTP(S) loopback origins without paths or user info. Native session writes require the exact same origin. CORS only allows GET/POST/PATCH/DELETE with Authorization/Content-Type/If-Match, exposes ETag/Location, and does not allow cross-origin credentials. For the narrowly scoped opt-in proxy mode and its mandatory isolation and gateway requirements, see [SWAG/auth gateway](../README.md#opt-in-swagauth-gateway).
- `CatalogApi:DatabasePath` must select an existing absolute canonical catalog path. Startup verifies label query readiness without seeding/migrating. The API must not be pointed at the scanner inventory database. The live catalog is not touched by automated tests.
- OpenAPI is generated from endpoints and explicit DTOs at `/openapi/v1.json`, including paging fields, bearer security, merge-patch content type, errors, and concurrency headers. Swagger generation uses Swashbuckle for the existing .NET 8 target; no interactive UI or public documentation route is exposed.

[HTTP integration tests](../tests/TrackStash.Catalog.Tests/LabelApiTests.cs) exercise temporary databases, access failures, malformed inputs, paging, identity preservation, legacy-write invalidation, competing edits, child reads, sanitized failures, OpenAPI, and refusal to migrate at startup. A real Kestrel loopback smoke test also verified all six operations. The [`.http` examples](../src/TrackStash.Catalog.Api/TrackStash.Catalog.Api.http) are the manual request harness.

The [React-admin application](../src/TrackStash.Catalog.Admin/README.md) implements label list/detail/create/edit with paged search/sorting and read-only aliases/references. A thin data provider translates the API shape; forms preserve the original read ETag, whitelist mutable fields, and use pessimistic saves. Stale writes display an explicit warning rather than automatically fetching a fresh token/retrying. Bearer keys and UI preferences live in memory only; native sessions survive page reload until logout, expiry or server restart. Logout clears cached catalog state, and React-admin telemetry is disabled.

Production builds are served at `/admin/` by the API when built assets are present. Vite development uses localhost:5173 with a local API proxy and explicit origin configuration. [Unit tests](../src/TrackStash.Catalog.Admin/src/catalog.test.ts) and [browser tests](../src/TrackStash.Catalog.Admin/e2e/labels.spec.ts) verify transport, authentication, list navigation, edits, and stale-write preservation using temporary catalogs.

Remaining work includes CLI adoption of the service interfaces, the PowerShell HTTP client, safe deletion, authenticated remote deployment, and create idempotency. Do not automatically retry POST until the latter has a persisted design.

### PowerShell HTTP Client

Keep it separate from the existing offline `TrackStash.Catalog.Artifacts` module:

- Proposed commands: `Connect-TrackStashCatalog`, `Get-TrackStashLabel`, `New-TrackStashLabel`, `Set-TrackStashLabel`, and subsequent alias/relationship commands.
- Return pipeline-friendly objects with IDs and concurrency metadata.
- Page explicitly by default and provide an explicit `-All` option.
- Mutations implement `SupportsShouldProcess`, `-WhatIf`, and `-Confirm`; `-WhatIf` sends no mutation. Detailed impact previews call read/preview endpoints.
- Surface structured API errors; do not convert failures into empty successful results.
- Keep credentials out of scripts/logs and avoid hidden global connection state. Allow explicit connection objects for multiple catalogs.

See the [PowerShell interface plan](powershell-interface/README.md).

## Expansion Path

| Resource | Intended direction |
| --- | --- |
| Artists | Canonical GUIDs, aliases, provider references, credits and appropriate relationships |
| Releases | Canonical GUIDs, label/artist links, release dates and recording placements |
| Recordings | Abstract track/master GUIDs; zero owned files required; many releases/representations; separate remasters |
| Genres/subgenres | Review existing taxonomy needs first; canonical terms, provider mappings, and explicit hierarchy rather than Beatport names as IDs |
| Playlists | Separate playlist identity and ordered entries; decide recording/release-placement targets, duplicate entries and versioning before designing persistence |
| Media files | Read-oriented links to Library inventory through an appropriate service; catalog does not acquire backup/scanning/tagging responsibilities |

Use `recordings` as the canonical abstract-track resource, not a second competing `tracks` identity. Future playlist export/playback can resolve catalog entries to available Library files; unavailable recordings remain valid catalog entries.

Hierarchical genre browsing, provider-style filters, charts, and discovery may draw inspiration from Beatport, but are deferred. Do not add a generic entity/relationship framework or premature tables for these future features.

## Label Implementation Readiness Inventory

### Implemented Foundation

[LabelService](../src/TrackStash.Catalog.Application/LabelService.cs) now provides label query, exact detail, create, and conditional update workflows. Its project references core only, accepts an injected `IStorageProvider`, owns each operation's transaction, and neither accepts database paths nor migrates on startup. It is available for CLI and HTTP composition; existing CLI commands have not been rewired.

The [core contracts](../../trackstash-core/src/TrackStash.Core/Storage/LabelQueries.cs) establish:

- `LabelQuery`/`LabelPage`: one-based pages, default 25, maximum 100, matching total even beyond the last page, and lightweight items without child collections/payloads.
- Search is a literal substring after shared strict normalization of the query and actual label/alias names (including aliases without stored normalization). It is not SQL wildcard, loose, fuzzy, or embedding search. Whitespace/punctuation-only queries are rejected.
- Optional exact normalized-name and provider filters combine with search using AND. `Source` can stand alone; `ExternalId` requires it. Provider comparisons are case-sensitive. Matching multiple aliases/references does not duplicate a label.
- Sort fields are name, sort name, or ID; ascending by default. String ordering is case-sensitive, nulls first ascending/last descending, with ascending ID as the tie-breaker. SQLite uses its binary ordering.
- Queries preserve all same-name or same-provider-reference candidates; they never select one as an identity decision. Legacy single-result lookup methods remain unchanged and must not be used to infer identity in the new surface.
- New service-created labels receive lowercase 32-character GUIDs. Existing IDs are returned and addressed verbatim, not rewritten or coerced. Create only accepts name/sort name, trims the name, computes normalization, and sets timestamps. The repository's create-only operation returns false on ID conflict without touching the existing aggregate; the service reports `Conflict`.
- `LabelUpdate` explicitly distinguishes an omitted field from a supplied value using `SetName`/`SetSortName`. Name cannot be null/blank; sort name can be cleared with null. Empty patches and values without their Set flag are invalid. An update never inserts a missing label and preserves IDs, creation time, payloads, aliases, references, and omitted fields.
- Successful updates return fresh detail and version. Missing and stale updates return distinct results without changes. Invalid input raises an argument exception with a parameter/message; provider failures propagate to the HTTP error handler.
- Detail projects aliases and references without raw provider payloads. Version is an opaque aggregate token, not a timestamp or public numeric counter.

SQLite migration **3, `label-aggregate-version`**, backfills existing labels without changing their IDs or metadata. Database triggers refresh opaque tokens for label insertion/scalar updates and alias/reference insertion/update/deletion, including existing upserts, YAML replace cleanup, and restore. Conditional updates compare ID and version in the UPDATE statement, not an earlier application-level read. A rolled-back edit also rolls back its token. Restore generates a new token so pre-deletion edits cannot be replayed.

Legacy upserts remain unconditional for compatibility; they invalidate tokens but do not themselves reject stale callers. Child-only changes invalidate the aggregate token without promising a change to `updated_utc`. Future adapters must implement equivalent atomic comparison and invalidation for every supported writer, including both endpoints of relationship mutations.

Apply migrations explicitly through the existing bootstrap workflow before using the new code against an existing catalog. Only temporary databases were migrated during implementation; the live catalog and scanner databases were not changed.

[Storage tests](../../trackstash-core/tests/TrackStash.Core.Tests/LabelRepositoryTests.cs) and [application tests](../tests/TrackStash.Catalog.Tests/LabelServiceTests.cs) cover the foundation, including competing writers. The local HTTP mapping is now specified and tested above; remote deployment and client integration remain future work.

### Pre-foundation Inventory

The following inventory records the starting point before the foundation above. Remaining child mutation, relationship, deletion, and HTTP gaps are not implicitly resolved by the new service.

### Reusable Building Blocks and Gaps

| Area | Existing implementation | Gap for the label API |
| --- | --- | --- |
| Identity and normalization | Core `EntityId` and `EntityNameNormalizer`; label DTO/model can carry canonical ID, name, sort name, timestamps | Reconcile GUID serialization across CLI import and API paths; enforce immutable IDs and server-owned normalization in application services |
| Exact label read | `ILabelRepository.GetByIdAsync`; SQLite implementation loads aliases and external references | Add API/application result mapping, missing-resource handling, and aggregate version; do not expose raw provider payloads by default |
| Paged list/search | Repository exposes unfiltered `CountAsync` | No list, filtered count, alias search, stable sort, or pagination contract; implement in the provider boundary rather than loading all labels in the host |
| Candidate lookup | `GetByNormalizedNameAsync` and `GetByExternalRefAsync` | Both return one result; SQLite uses `LIMIT 1`. They cannot report ambiguous identities and are not suitable as authoritative duplicate-resolution methods for the new API |
| Creation/update | Transactional `UpsertAsync` persists label fields and adds/updates supplied aliases/references | No create-only collision result, missing-on-update result, field patch semantics, or expected-version check. API updates must not accidentally insert or clear omitted metadata |
| Alias/reference inspection | Exact label read hydrates child collections | Safe to project read DTOs; avoid per-label child hydration for list responses |
| Alias/reference editing | Aggregate upsert adds/updates child rows | No dedicated remove operation or child version handling. Define child-resource identity and explicit mutations before exposing editing |
| Provider-reference integrity | Composite key is `(label_id, source, external_id)` | Same provider reference can be attached to multiple labels; the index on `(source, external_id)` is not unique. Detect existing conflicts and design transactional enforcement before exposing reference mutations |
| Atomic concurrency | `IUnitOfWork` provides commit/rollback; SQLite creates transactions | Neither label model nor schema has a revision token or compare-and-write operation. A transaction alone does not establish stale-edit detection |
| Safe deletion | Shared dependency analysis, owned cleanup, deletion, tombstone and restore contracts/services | Reuse domain checks, but map physical table/column diagnostics to public relationship names; add HTTP preconditions without bypassing existing checks |
| Label relationships | Core label design describes parent/imprint/brand/distribution relationships | No label relationship model/repository/table in the inspected implementation; separate persistence and validation increment |
| Shared application layer | `CatalogCommands`, core import service, and YAML entity services already compose repositories | Existing command requests carry database/file paths, and YAML applies desired-state aggregates. Extract provider-bound label use cases rather than wrap file/CLI operations as HTTP |
| Host/client infrastructure | Existing catalog is a local executable; offline artifact module has a separate purpose | No API host, HTTP DTOs, authentication, ETags, OpenAPI, React-admin data provider, or PowerShell HTTP client yet |

### Existing Behavior Not to Reuse Blindly

- Normalized names are indexed, not unique. The label seed review already identified identical names with different provider IDs. A label name is not an immutable identity.
- Existing import and YAML resolution can reuse the first normalized-name match. New interactive API creation must not inherit that behavior as an implicit merge or arbitrary selection.
- `UpsertAsync` updates nullable core fields and provider payloads from the supplied model. A name-only edit must first preserve untouched state and must use an update-specific concurrency-aware operation.
- Alias/reference upsert is additive; omitting a child collection does not remove existing children. Conversely, YAML `replace` explicitly cleans owned rows. Neither behavior should implicitly determine HTTP patch semantics.
- Current delete DTOs report database table/column names. These are useful for local administration but not an appropriate provider-independent public error contract.
- Existing entity IDs are strings, including legacy/example values. Freezing a GUID wire format does not authorize rewriting persisted identities.
- All writers must participate in the revision policy: HTTP, local CLI, imports, alias/reference mutations, and any restore workflow. An API-only revision counter would miss edits made through other paths.

### First Engineering Increment (Now Implemented)

The foundation above implements this minimum before adding controllers:

1. A paged label query/result with explicit search/filter/sort fields, total count, and stable ID tie-breaker.
2. Exact label detail projection with aliases/provider references and an opaque version.
3. Distinct create and conditional-update outcomes (created, missing, stale, invalid, conflict), preserving unrelated state.
4. A persisted revision and atomic expected-version update, with a plan for existing writers and migration compatibility.
5. A catalog application service accepting an injected storage provider, not a caller-supplied database path.

The storage implementation preserves same-name labels and exposes candidate ambiguity rather than inferring identity from text. Relationship editing, child mutations, merges, and deletion endpoints remain outside this increment. Existing deletion/restore currently derives tombstone content from `source_payload_json`, not a full relational snapshot; verify and correct that limitation before offering safe lifecycle endpoints.

### Contract Decisions Resolved for the Initial Host

The initial host resolves these choices as described above:

- New canonical GUID output and verbatim legacy IDs, without changing stored IDs.
- Shared search semantics, sortable fields, page limits, and all ambiguous provider-reference candidates.
- Strict JSON Merge Patch allowlist/null handling and aggregate revisions across existing writers.
- Loopback development hosting with a bearer key and exact same-origin/configured loopback browser origins; optional isolated proxy hosting is described in the deployment notes.

Future remote access requires a separate explicit access policy. The initial host does not ship an unauthenticated API mode.

### Source and Test Anchors

- [Core storage contracts](../../trackstash-core/src/TrackStash.Core/Storage/Contracts.cs)
- [Core models](../../trackstash-core/src/TrackStash.Core/Storage/Models.cs)
- [Normalization](../../trackstash-core/src/TrackStash.Core/Normalization/EntityNameNormalizer.cs)
- [GUID helper](../../trackstash-core/src/TrackStash.Core/Identifiers/EntityId.cs)
- [SQLite repositories](../../trackstash-core/src/TrackStash.Core.Sqlite/Repositories.cs)
- [SQLite migrations](../../trackstash-core/src/TrackStash.Core.Sqlite/Migrations.cs)
- [SQLite unit of work](../../trackstash-core/src/TrackStash.Core.Sqlite/SqliteUnitOfWork.cs)
- [Delete contracts](../../trackstash-core/src/TrackStash.Core/Storage/DeleteContracts.cs)
- [Catalog facade](../src/TrackStash.Catalog/CatalogCommands.cs)
- [YAML apply service](../src/TrackStash.Catalog/Entities/EntityYamlService.cs)
- [Existing import integration tests](../tests/TrackStash.Catalog.Tests/ImportCsvIntegrationTests.cs)
- [Existing deletion integration tests](../tests/TrackStash.Catalog.Tests/DeleteEntityIntegrationTests.cs)

Paths above are relative to this document's directory. Existing catalog tests cover imports, summary, deletion and command-line flows. Focused tests cover foundation service/adapter behavior, HTTP contracts, concurrent conditional updates, and GUI workflows using temporary catalogs; PowerShell client tests remain future work.

## Implementation Plan and Acceptance Gates

1. Inventory reusable catalog/core contracts and gaps: paged search/count, safe updates, atomic versioning, alias/reference operations, relationship persistence, and diagnostics.
2. Freeze the label DTO, query, patch, identity-format, concurrency, error, and access contracts; document examples/OpenAPI expectations.
3. Extract only the shared application use cases needed; implement/test provider-independent services and SQLite adapter support.
4. Add `TrackStash.Catalog.Api` with local configuration, explicit storage selection, OpenAPI, and label endpoints. Test against a temporary catalog, not the live scanner database.
5. Add the minimal React-admin label list/detail/create/edit screens and PowerShell client against the same API.
6. Add label relationship persistence and workflows, then safe deletion and duplicate/merge review as separate increments.
7. Expand to other entities after the label contract has proven usable.

Tests must cover pagination totals/stable sorting, validation, normalization, immutable IDs, create/reapply identity behavior, stale edits, transactional rollback, missing resources, aliases/provider-reference ambiguity, safe deletion, and client error handling. Add relationship direction/cycle and merge-redirect tests with those capabilities. Verify UI and PowerShell behavior, not just repository methods.

Before expanding the host to remote deployment, settle its access policy rather than assuming the local bearer-key policy is sufficient. Planning does not authorize changes to existing catalog data, media files, or running Library jobs.

# Remote scanner inventory

The optional `POST /api/v1/remote-inventory/batches` accepts up to 100 scanner
metadata records using only the configured device token, with a 1 MiB body
limit and fingerprints up to 800,000 characters. Track number, disc number
and BPM tags preserve either scanner text or numeric values. Its credential
does not authorize ordinary catalog APIs. Transactions
upsert records by owner, device and scanner-local media ID; older scans cannot
replace newer ones. Retries are safe, incomplete uploads do not delete records,
and a pass is not a consistent snapshot. The administrator-only
`GET /api/v1/remote-inventory` provides paginated browsing (`pageSize` 1–100,
default 25) and title, artist, label or release search. Administrator-only `POST /api/v1/remote-inventory/match-proposals`
suggests existing Recordings using scan metadata; `POST /api/v1/remote-inventory/matches`
saves explicit selections atomically, recording their unverified scanner snapshot.
Neither operation reads remote files or uploads audio. Existing links are not
overwritten; changed scan snapshots must be reloaded. Owner IDs do not yet
provide user isolation.
