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
