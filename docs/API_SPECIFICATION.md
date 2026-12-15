# API specification

The live OpenAPI document (request/response schemas and error codes for every endpoint) is
served at `/api/docs` (Swagger UI) and `/api/docs-json`. Request and response shapes are Zod
schemas in `packages/api-contract`, shared with the web app.

## Conventions

- All routes are under `/api`. The browser calls them same-origin through the Next.js rewrite.
- Success: `{ "data": ..., "meta"?: ... }`. Error:
  `{ "error": { "code", "message", "details"?, "requestId" } }` (ADR-0015). `requestId` is also
  returned in the `X-Request-Id` header.
- Every route except `/api/health`, `/api/limits` and `POST /api/session` needs a valid session
  cookie (`401 SESSION_REQUIRED`).
- Project-scoped routes: `404 NOT_FOUND` when the session has no access, identical to a
  missing id; `400 INVALID_ID` for a malformed id (ADR-0016).
- State-changing requests from an origin outside `WEB_ORIGINS`: `403 ORIGIN_NOT_ALLOWED`.
- Rate limited: `429 RATE_LIMITED` with `Retry-After` (ADR-0021).

## Implemented (Phase 2 API)

### Meta and session

| Method | Path           | Description                                                                                          |
| ------ | -------------- | ---------------------------------------------------------------------------------------------------- |
| GET    | `/api/health`  | Postgres + Redis status (not wrapped). 200 `ok`, 503 `degraded`                                      |
| GET    | `/api/limits`  | Configured limits for client-side checks (characters, bytes, pages, file types)                      |
| POST   | `/api/session` | Returns `{ expiresAt, created }`; creates the session cookie if there is no valid one (rate limited) |

### Projects and access links

| Method               | Path                                     | Description                                                                                                                                                                            |
| -------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                  | `/api/projects`                          | Projects the session can open, most recently opened first; `meta.total`                                                                                                                |
| POST                 | `/api/projects`                          | Body `{ name, description?, outputLanguage? = EN }`. Returns `{ project, accessLink: { token, issuedAt } }`; the token is shown once. `409 PROJECT_LIMIT_REACHED` past 100 per session |
| GET / PATCH / DELETE | `/api/projects/:id`                      | Includes `requirementCount` and `testCaseCounts`. DELETE is a hard delete (204)                                                                                                        |
| GET                  | `/api/projects/:id/access-links/current` | `{ issuedAt, lastUsedAt }`, never the token                                                                                                                                            |
| POST                 | `/api/projects/:id/access-links`         | New link; revokes the old one and the access it granted                                                                                                                                |
| POST                 | `/api/access-links/exchange`             | Body `{ token }` from the URL fragment. `{ projectId }`; every failure is the same 404                                                                                                 |

### Requirements

| Method | Path                                     | Description                                                                                                                                                                       |
| ------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/projects/:id/requirements`         | Summaries: `itemCount`, `charCount`, `file`                                                                                                                                       |
| POST   | `/api/projects/:id/requirements/preview` | Body `{ text }`. Returns cleaned `text`, `charCount`, `items`, `warnings`; saves nothing. `413 TEXT_TOO_LONG` over 50,000 characters                                              |
| POST   | `/api/projects/:id/uploads`              | Multipart, field `file` (PDF/DOCX/TXT, max 10 MB). Stores the file and returns `{ uploadedFileId, fileName, sourceType, pageCount, sizeBytes, text, charCount, items, warnings }` |
| POST   | `/api/projects/:id/requirements`         | Body `{ title, sourceType, content, uploadedFileId?, items: [{ content, heading?, sourcePage? }] }`. Items get new codes in order                                                 |
| GET    | `/api/requirements/:id`                  | Full requirement with `content`, live `items` and `locked`                                                                                                                        |
| PATCH  | `/api/requirements/:id`                  | Body `{ title?, content?, items? }`. Items with `code` keep it, new items get new codes, omitted items are removed (ADR-0018)                                                     |
| DELETE | `/api/requirements/:id`                  | Deletes the requirement, its items and its file (204)                                                                                                                             |

Upload and requirement error codes:

| Status | Code                          | When                                                                                                                                                                                   |
| ------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `FILE_REQUIRED`               | No file in the `file` field                                                                                                                                                            |
| 400    | `UNKNOWN_ITEM_CODE`           | PATCH sends a code that is not a live item of the requirement                                                                                                                          |
| 409    | `UPLOAD_ALREADY_USED`         | The upload already belongs to a requirement                                                                                                                                            |
| 409    | `REQUIREMENT_LOCKED`          | PATCH/DELETE while a generation is PENDING or PROCESSING                                                                                                                               |
| 413    | `FILE_TOO_LARGE`              | File over 10,485,760 bytes (or a PDF with more text than the extractor output cap)                                                                                                     |
| 413    | `ARCHIVE_EXPANSION_TOO_LARGE` | DOCX that expands to more than 100 MB uncompressed (zip bomb, ADR-0025)                                                                                                                |
| 413    | `TEXT_TOO_LONG`               | Requirement text, or the combined text of its items, over 50,000 (manual) or 200,000 (uploaded) characters; `details: { limit, actual, field? }`, `field: "items"` for the item budget |
| 415    | `UNSUPPORTED_FILE_TYPE`       | Extension not PDF/DOCX/TXT, or content does not match it                                                                                                                               |
| 422    | `TOO_MANY_PAGES`              | PDF over 50 pages; `details: { pageCount, limit }`                                                                                                                                     |
| 422    | `ENCRYPTED_FILE`              | PDF that needs a password to open (owner-password-only PDFs are accepted, ADR-0024)                                                                                                    |
| 422    | `NO_EXTRACTABLE_TEXT`         | Scanned PDF or no text                                                                                                                                                                 |
| 422    | `CORRUPT_FILE`                | Damaged file                                                                                                                                                                           |
| 422    | `UNSUPPORTED_ENCODING`        | TXT not UTF-8, UTF-16 with BOM or TIS-620                                                                                                                                              |
| 503    | `AI_ENGINE_UNAVAILABLE`       | The AI engine is down or timed out                                                                                                                                                     |

Items: at most 1,000 per requirement (storage limit). A generation covers at most 200 items;
that limit is applied in Phase 4 when a generation starts.

Every endpoint except `/api/health` can return `429 RATE_LIMITED` (documented in Swagger).
Rate limits per session: 60 previews and 20 uploads per hour, 5 link exchanges per minute,
300 requests per minute overall.

## Planned

### Generations (Phase 4)

| Method | Path                         | Description                                                                                |
| ------ | ---------------------------- | ------------------------------------------------------------------------------------------ |
| POST   | `/api/generations`           | Body `{ requirementId, outputLanguage? }`. Enforces quotas (ADR-0006). 202 with generation |
| GET    | `/api/generations/:id`       | Status for polling, warnings, error                                                        |
| POST   | `/api/generations/:id/retry` | Only from FAILED                                                                           |

### Test cases (Phase 5)

| Method               | Path                           | Description                                                                      |
| -------------------- | ------------------------------ | -------------------------------------------------------------------------------- |
| GET                  | `/api/projects/:id/test-cases` | Filters: status, type, priority, generation, requirement item; live rows only    |
| GET / PATCH / DELETE | `/api/test-cases/:id`          | PATCH of content fields sets `is_edited`; DELETE is a soft delete (USER_DELETED) |
| POST                 | `/api/test-cases/:id/approve`  | Sets APPROVED and `approved_at`                                                  |
| POST                 | `/api/test-cases/:id/reject`   | Sets REJECTED and clears `approved_at` (ADR-0013)                                |

### Exports (Phase 5)

| Method | Path                        | Description                                      |
| ------ | --------------------------- | ------------------------------------------------ |
| POST   | `/api/projects/:id/exports` | Body `{ format: XLSX \| CSV \| JSON, filters? }` |
| GET    | `/api/exports/:id`          | Status                                           |
| GET    | `/api/exports/:id/download` | File stream; CSV has a UTF-8 BOM                 |

## Open items

- Pagination style (cursor vs offset) for list endpoints.
