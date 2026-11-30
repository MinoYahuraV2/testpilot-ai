# API specification

Status: outline. Endpoints are implemented from Phase 2. The live OpenAPI document is
served at `/api/docs` (Swagger UI) and `/api/docs-json`.

All routes are under `/api`. All project-scoped routes require a valid session cookie
that owns the project (ADR-0008). Errors use one JSON shape (to be fixed in Phase 2):
`{ "statusCode", "error", "message", "details?" }`.

## Implemented (Phase 1)

| Method | Path          | Description                                       |
| ------ | ------------- | ------------------------------------------------- |
| GET    | `/api/health` | Postgres + Redis status. 200 `ok`, 503 `degraded` |

## Planned

### Session and access (Phase 2)

| Method | Path                             | Description                                                                                        |
| ------ | -------------------------------- | -------------------------------------------------------------------------------------------------- |
| POST   | `/api/session`                   | Create or refresh the anonymous session cookie (TTL `SESSION_TTL_DAYS`, default 90 days, ADR-0014) |
| POST   | `/api/projects/:id/access-links` | Issue a recovery/share link (revokes the previous one); token returned once                        |
| POST   | `/api/access-links/exchange`     | Body `{ token }` from the URL fragment; attaches the project to the current session                |

### Projects and requirements (Phase 2)

| Method               | Path                             | Description                                                                    |
| -------------------- | -------------------------------- | ------------------------------------------------------------------------------ |
| GET / POST           | `/api/projects`                  | List the session's projects / create (`name`, `description`, `outputLanguage`) |
| GET / PATCH / DELETE | `/api/projects/:id`              | Read / update / delete                                                         |
| GET / POST           | `/api/projects/:id/requirements` | List / create (manual text or file upload)                                     |
| GET / PATCH / DELETE | `/api/requirements/:id`          | Read / update / delete                                                         |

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
