# Decision log

Architecture and product decisions for TestPilot AI. Each entry records the
decision, who confirmed it, and its consequences. New decisions get the next
number; superseded entries stay and point to their replacement.

Status values: **Accepted** (in force), **Superseded**, **Proposed**.

---

## ADR-0001 Queue and service boundaries

- Status: Accepted (BA proposal, product owner approved 2026-11-30)
- Decision: The BullMQ worker runs in NestJS (separate process, `apps/api/src/worker.ts`).
  It calls the Python AI engine over HTTP with a timeout and retries. Python never
  consumes Redis and never writes the database. NestJS validates AI output and persists it.
- Consequences:
  - BullMQ job id = generation id, so a generation cannot be enqueued twice.
  - BullMQ lock duration must exceed `AI_ENGINE_TIMEOUT_MS`, or a stalled job is retried
    while the first HTTP call is still running.
  - The AI engine is stateless; retrying a call is always safe.

## ADR-0002 AI logic lives in Python

- Status: Accepted
- Decision: Requirement analysis, the QA Rules Engine and LLM calls are implemented in
  `services/ai-engine` from Phase 3. No throwaway NestJS AI prototype.

## ADR-0003 Single source for the AI contract

- Status: Accepted
- Decision: Pydantic models -> JSON Schema -> generated TS types in `packages/shared-schemas`.
  NestJS validates AI responses at runtime with Ajv against the same JSON Schema files.
- Scope: covers the AI contract only. The DB schema (Prisma) and REST request/response
  shapes (Zod, shared by web and api) are separate sources. `packages/shared-types`
  mirrors Prisma enums and a unit test (`enum-parity.test.ts`) fails on drift.

## ADR-0004 Export in NestJS

- Status: Accepted
- Decision: XLSX/CSV/JSON export is implemented in NestJS (exceljs). No Pandas.
- Consequence: CSV export must start with a UTF-8 BOM so Excel shows Thai text correctly (Phase 5).

## ADR-0005 Validation split and duplicate detection

- Status: Accepted
- Decision: Hard validation (schema, unique IDs, at least one step) blocks saving. Soft
  validation (meaningful expected results, contradictions, output-language mismatch) produces
  warnings stored in `generations.validation_warnings`. MVP duplicate detection uses
  normalized exact / near-exact text only; semantic dedup comes later.
- Note: Thai has no spaces between words, so text normalization for dedup needs Thai-aware handling.

## ADR-0006 Input limits, quotas and retention

- Status: Accepted (product owner, 2026-11-30)
- Decision (defaults, all overridable via env; see `.env.example` and `apps/api/src/config/env.ts`):

  | Setting                            | Default                                        |
  | ---------------------------------- | ---------------------------------------------- |
  | Manual text max length             | 50,000 characters                              |
  | Upload max size / pages            | 10 MB / 50 pages                               |
  | Requirement items per generation   | 200                                            |
  | Test cases per generation          | 100                                            |
  | LLM chunk size                     | ~8,000 input tokens, split by requirement item |
  | Active generations per requirement | 1 (also enforced by a partial unique index)    |
  | Active generations per project     | 3                                              |
  | Generations per project per day    | 30                                             |
  | Uploaded file retention            | 30 days                                        |
  | Export file retention              | 7 days                                         |

## ADR-0007 Generation lifecycle (REVIEW_REQUIRED -> COMPLETED)

- Status: Accepted (product owner, 2026-11-30)
- Decision:
  - `PENDING` -> `PROCESSING` when the worker picks the job.
  - `PROCESSING` -> `REVIEW_REQUIRED` when results are validated and saved.
  - `REVIEW_REQUIRED` -> `COMPLETED` when no live `DRAFT` cases produced by that generation
    remain (each one approved, rejected, deleted or superseded).
  - A generation that produces zero valid test cases -> `FAILED`.
  - Retry (`POST /api/generations/:id/retry`) reruns the same generation and increments `attempt_count`.

## ADR-0008 Anonymous access model

- Status: Accepted (BA decision, product owner approved 2026-11-30)
- Decision:
  - An anonymous browser session (`anonymous_sessions`) owns many projects
    (`projects.owner_session_id`), so the dashboard can list them.
  - The session token is 256-bit random, sent in an `httpOnly; Secure; SameSite=Lax` cookie.
    The DB stores only `HMAC-SHA256(token, TOKEN_PEPPER)`.
  - Each project can have a recovery/share link (`project_access_tokens`): shown once, token
    in the URL fragment `#t=...` (never sent to servers or logged), exchanged by `POST` for
    access, which attaches the project to the current session. Issuing a new link revokes the old one.
  - Lost cookie and lost link = unrecoverable in the MVP.
  - Never authorize by project UUID alone. Every query on project data filters by `project_id`
    after the session/token check.
  - The browser reaches the API only through the Next.js `/api` rewrite, so cookies are
    first-party and CORS is not enabled.

## ADR-0009 Priority values

- Status: Accepted
- Decision: `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`.

## ADR-0010 Regeneration

- Status: Accepted (product owner, 2026-11-30)
- Decision:
  - Regenerating supersedes only test cases that are `DRAFT`, `is_edited = false`, not already
    deleted, and produced by an earlier generation of the **same requirement**.
  - `APPROVED`, `REJECTED` and human-edited cases are kept.
  - Superseding happens at save time, in the same transaction that inserts the new cases.
    A failed or invalid generation leaves existing drafts untouched.
  - Superseded cases are soft-deleted: `deleted_at`, `deletion_reason = SUPERSEDED`,
    `superseded_by_generation_id`. User deletes use `deletion_reason = USER_DELETED`.
  - New cases continue the project-wide `TC-xxxx` sequence; codes of deleted cases are never reused.
  - `generations.regenerated_from_id` links a regeneration to the generation it replaces.
  - `is_edited` becomes true when a human changes content fields or steps; approve/reject does not set it.
  - Phase 4: `REJECTED` cases are passed to the LLM as negative context so they are not
    generated again, and new cases are de-duplicated against kept cases.

## ADR-0011 Output language

- Status: Accepted (product owner, 2026-11-30)
- Decision: `OutputLanguage` enum `EN` / `TH`. `projects.output_language` defaults to `EN`.
  `generations.output_language` is resolved at creation (request override, else project default)
  and never changes afterwards. Test case content is generated in that language; field names
  and enum values stay English.

## ADR-0012 Phase 1 tooling

- Status: Accepted (Developer, 2026-11-30)
- Decision:
  - Node 26.13.0 is pinned per project with pnpm `devEngines.runtime` (pnpm downloads it),
    plus `.nvmrc` for CI. The machine's global Node version does not matter.
  - Docker images use `node:26.13.0-slim` (Debian). Alpine fails because pnpm's downloaded
    Node runtime is a glibc build.
  - Partial indexes and CHECK constraints are hand-written in the init migration
    (Prisma's `partialIndexes` preview feature is not enabled). CI fails if
    `prisma migrate diff` reports drift.
  - NestJS 12 is used; `@nestjs/bullmq` 12.0.2 and `@nestjs/swagger` 12.1.3 are compatible,
    so there was no fallback to NestJS 11. BullMQ stays on 5.x (6.x changed its backend model).

## ADR-0013 Reject endpoint

- Status: Accepted (product owner, 2026-11-30)
- Decision: `POST /api/test-cases/:id/reject` is an official endpoint, implemented in Phase 5.
  It sets `status = REJECTED` and clears `approved_at`. It does not set `is_edited`.
- Consequences: rejected cases count as reviewed for ADR-0007, are kept on regeneration and
  are sent to the LLM as negative context (ADR-0010).

## ADR-0014 Anonymous session lifetime

- Status: Accepted (product owner, 2026-11-30)
- Decision: Anonymous sessions live 90 days (`SESSION_TTL_DAYS`, default 90, already in
  `apps/api/src/config/env.ts` and `.env.example`). `anonymous_sessions.expires_at` and the
  cookie max-age are set from it.
- Consequences: after expiry the user needs a project access link (ADR-0008) to get back in.

## ADR-0015 Response envelope and errors

- Status: Accepted (Phase 2 plan, product owner approved 2026-11-30)
- Decision: Success responses are `{ "data": ..., "meta"?: ... }`. Errors are
  `{ "error": { "code", "message", "details"?, "requestId" } }` from one global exception
  filter. Codes are a fixed list in `packages/api-contract` (`ERROR_CODES`). Unexpected errors
  are `500 INTERNAL_ERROR` with no internal detail. `GET /api/health` is not wrapped.
- Validation uses Zod schemas from `packages/api-contract` through Nest 12's
  `StandardSchemaValidationPipe`; unknown fields are stripped.

## ADR-0016 Access checks and link revocation

- Status: Accepted (product owner, 2026-11-30, questions 1-3)
- Decision:
  - `project_session_access` lists which sessions may open which projects (`CREATOR` or
    `ACCESS_LINK`). Every project-scoped query goes through `ProjectAccessService`.
  - No access: `404 NOT_FOUND`, identical to a random UUID. No valid session:
    `401 SESSION_REQUIRED`. Malformed id: `400 INVALID_ID`.
  - Re-issuing a link revokes the old link and removes access of every session that joined
    through it. The session that re-issues keeps access.
  - Link users have the same rights as the creator (no roles in the MVP; the link is also the
    owner's recovery path).

## ADR-0017 Session lifetime details

- Status: Accepted (product owner, 2026-11-30, question 4); extends ADR-0014
- Decision: Sliding TTL of 90 days from last activity. `expires_at` and the cookie are
  refreshed at most once per `SESSION_REFRESH_INTERVAL_HOURS` (24); `last_seen_at` at most
  once per `SESSION_TOUCH_INTERVAL_MINUTES` (60). Sessions are created only by
  `POST /api/session` (rate limited), never as a side effect of other requests.
  `COOKIE_SECURE` defaults to `true`; local dev may set `false` (Safari rejects Secure cookies
  on http://localhost).
- State-changing requests with an `Origin` header outside `WEB_ORIGINS` get
  `403 ORIGIN_NOT_ALLOWED` (CSRF defence in depth on top of `SameSite=Lax`).

## ADR-0018 Requirement items and editing

- Status: Accepted (product owner, 2026-11-30, question 8)
- Decision:
  - Splitting is deterministic (AI engine `/split`): headings, numbered lists, bullets,
    requirement IDs and paragraphs. No LLM. Users review and edit items before saving.
  - Codes `REQ-001...` come from `projects.requirement_seq`, reserved atomically in the save
    transaction, in item order.
  - Editing: items sent with a code keep it, items without a code get new codes, live items
    left out are soft-deleted (`deleted_at`). Codes are never reused.
  - Editing or deleting a requirement is rejected with `409 REQUIREMENT_LOCKED` while a
    generation for it is `PENDING` or `PROCESSING`.
  - Phase 5: test cases that reference a soft-deleted code show "source requirement removed".

## ADR-0019 Extraction, Thai text and limits

- Status: Accepted (product owner, 2026-11-30, questions 5-7; Step 0 spike)
- Decision:
  - Extraction runs in the stateless AI engine (`/extract`). PDF text comes from Poppler
    `pdftotext`; pypdf checks structure, encryption and page count. DOCX via python-docx; TXT as
    UTF-8 (with/without BOM), UTF-16 with BOM, fallback TIS-620/Windows-874.
  - Spike result (generated Thai fixtures): pypdf, pdfminer/pdfplumber and PDFium read the
    Word-exported PDF correctly but lose 30-60% of characters on the LibreOffice PDF, whose
    shaped Thai glyphs are mapped only through `/ActualText`. Poppler matched all three PDFs
    exactly. pdfplumber was dropped.
  - Line wraps in PDFs are re-joined using line geometry from `pdftotext -bbox-layout` (gap
    below 70% of the document's paragraph gap). Known limit: a wrap at a space between two Thai
    words loses that space.
  - Every text (manual, extracted, edited) is normalized the same way: NFC, Thai PUA glyphs
    mapped back, sara am recombined, tone/vowel order fixed, controls and invisible characters
    removed, whitespace collapsed. Limits count Unicode code points after normalization.
  - Limits (env): manual text 50,000 characters; uploaded text 200,000; files 10 MB; PDFs 50
    pages; DOCX no page limit (page counts are unreliable). Extension and content (magic bytes)
    must agree. PDFs that need a password to open (`ENCRYPTED_FILE`; owner-password-only PDFs are accepted, ADR-0024), PDFs without a text layer
    (`NO_EXTRACTABLE_TEXT`), DOCX zip bombs (`ARCHIVE_EXPANSION_TOO_LARGE`, > 100 MB uncompressed, ADR-0025) and broken
    files (`CORRUPT_FILE`) have their own error codes.

## ADR-0020 Uploads and deletes

- Status: Accepted (product owner, 2026-11-30, questions 10-11)
- Decision: One uploaded file becomes at most one requirement (`requirements.uploaded_file_id`
  is unique); the title defaults to the file name and is editable. Project delete is a hard
  delete after a confirm dialog, no undo; deleting a requirement also deletes its file.
  Stored files are removed after the database commit (best effort; the cleanup job catches
  failures).

## ADR-0021 Rate limits and client IP

- Status: Accepted (Phase 2 plan)
- Decision: Fixed-window counters in Redis, shared by all API instances; fail open if Redis is
  down. Default 300 requests/min per session; stricter limits on session creation, link
  exchange, previews and uploads (`RATE_LIMIT_*` in `.env.example`).
- Per-IP limits apply only when `TRUST_PROXY_HOPS > 0`. Topology (made explicit after code
  review M1): local dev and docker compose run browser -> web (Next.js rewrite) -> API, which
  is one hop, so `.env.example` and compose set `TRUST_PROXY_HOPS=1`. The rewrite passes a
  client-sent `X-Forwarded-For` through but does not set it (Step 0 spike, re-checked through
  the real Next.js dev server): with the header, per-IP limits apply per client; without it,
  all clients share the web server's bucket. In dev the header is client-controlled, so
  production must put a load balancer in front of the web app that overwrites
  `X-Forwarded-For` with the client address. The schema default stays 0 (trust nothing)
  for unknown deployments. Session creation and link exchange keep global fallback limits
  (`RATE_LIMIT_SESSION_CREATE_GLOBAL_PER_MINUTE`, `RATE_LIMIT_EXCHANGE_GLOBAL_PER_MINUTE`),
  so they stay bounded when the client IP is unknown. IPs are only used as HMAC-hashed
  Redis keys.

## ADR-0022 File storage and cleanup

- Status: Accepted (product owner, 2026-11-30, question 9)
- Decision: `StorageProvider` interface (put/get/delete/exists/list); `STORAGE_PROVIDER=local`
  now, S3 later. Keys are generated (`projects/<id>/uploads/<uuid>`), never user file names.
  File bytes are never stored in Postgres. A daily worker job (`CLEANUP_CRON`) removes:
  uploads past `retain_until` (30 days; row kept with `deleted_at`), unattached uploads older
  than 24 h, export files past `expires_at` (7 days), sessions expired/revoked over 30 days ago,
  and orphaned files older than 1 h.

## ADR-0023 Concurrency and integrity rules (code review fixes)

- Status: Accepted (product owner approved the review findings, 2026-12-15)
- Decision:
  - Every mutation of project data authorizes inside its own transaction: it locks the
    project row (`SELECT ... FOR UPDATE`) and then checks `project_session_access` in a
    separate statement, so the check sees every committed revocation. Lock order is project,
    then requirement, then upload. Read-only endpoints check access without locking.
  - Link rotation and link exchange take the same project lock. Exchange re-reads the token
    after taking it, so a link revoked by a concurrent re-issue never grants access. Rotation
    revokes the old link before inserting the new one; a partial unique index allows one
    active link per project.
  - Composite foreign keys keep references inside one project: an access grant's link
    (`access_token_id`, `project_id`) and a requirement's upload (`uploaded_file_id`,
    `project_id`). An upload that a requirement uses cannot be deleted on its own.
  - The cleanup job deletes an unattached upload row in one conditional statement before it
    deletes the bytes; attaching locks the upload row, so the two cannot interleave.
  - Unexpected errors are logged as error type, request id and stack frames only (no message).
  - `pdftotext` output is capped (`pdftotext_max_output_bytes`), and leftover temp files
    are swept when the AI engine starts.
  - `normalize_text` repeats its Thai repairs until nothing changes, so it is idempotent
    (property test over 20,000 random strings).
  - `COOKIE_SECURE=false` is rejected when `NODE_ENV=production`.

## ADR-0024 PDF encryption policy

- Status: Accepted (product owner decision D1, 2026-12-15)
- Decision: A PDF that opens with an empty user password is accepted and extracted
  normally. That covers files with only an owner password (printing or copying
  restricted). A PDF that needs a user password to open is rejected with
  `422 ENCRYPTED_FILE`.
- Tests: fixture `limits/owner_only.pdf` is accepted and matches its expected text;
  `limits/encrypted.pdf` is rejected.

## ADR-0025 Requirement text limits and engine boundaries (step-7 review follow-ups)

- Status: Accepted (product owner, 2026-12-15)
- Decisions:
  - DOCX files that expand past 100 MB uncompressed are rejected with their own code,
    `413 ARCHIVE_EXPANSION_TOO_LARGE` (decision D2), instead of `FILE_TOO_LARGE`, which now
    means only "the uploaded file is over 10 MB" (or a PDF with more text than `pdftotext`
    output allows).
  - The combined text of a requirement's items has the same budget as its text: 50,000
    characters for manual requirements, 200,000 for uploaded ones. It is checked on create and
    on every PATCH that sends items, after normalization (`413 TEXT_TOO_LONG`,
    `details.field = "items"`).
  - Two different item limits apply:
    - **Per requirement: at most 1,000 items** (`MAX_ITEMS_PER_REQUIREMENT` in
      `packages/api-contract`). This is a storage and validation limit. The AI engine
      `/normalize` accepts exactly the batch this needs: 1 + 2 x 1,000 = 2,001 texts.
    - **Per generation: at most 200 items** (`LIMIT_REQUIREMENT_ITEMS_PER_GENERATION`,
      ADR-0006). Phase 4 enforces it when a generation starts. A requirement may have more
      items than one generation covers; the preview shows the `ITEMS_OVER_GENERATION_LIMIT`
      warning.
  - Any unusable AI engine answer is `503 AI_ENGINE_UNAVAILABLE`: unreadable body, invalid
    JSON, wrong shape, a `/normalize` answer with the wrong number of texts, or an error code
    the API does not know. Title-only edits and deletes do not call the engine and work while
    it is down.
  - The upload's file type comes from the full original name. Only the stored display name is
    shortened to 255 characters, and it keeps the extension.
  - `UPLOAD_ALREADY_USED` is returned only for the unique index
    `requirements_uploaded_file_id_project_id_key`.
  - Reads include session membership in the query that returns the data.
  - Every rate-limited endpoint documents `429` (`@ApiRateLimited()` on every controller;
    `@RateLimit()` adds it too).
  - Thai normalization orders each cluster of combining marks canonically in one pass:
    vowels, then mai taikhu, then tone marks, then other signs; repeats dropped; sara am
    recombined. It replaces the repeated-repair loop and is idempotent by construction
    (property tests with mark runs up to 60).
  - The Node storage provider removes its temp file when a write fails. The cleanup job
    deletes `.tmp` files older than 1 hour left by crashes.
