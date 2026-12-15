# Database design

PostgreSQL 18, managed by Prisma 7. Source of truth: `prisma/schema.prisma` plus
hand-written SQL at the end of `prisma/migrations/20261130072250_init/migration.sql`.
Decisions referenced as ADR-xxxx are in [DECISIONS.md](DECISIONS.md).

## Conventions

- Primary keys are UUIDv7 (`uuid(7)`), time-ordered so B-tree inserts stay local.
- Tables and columns are `snake_case` in Postgres, `camelCase` in TypeScript (`@map` / `@@map`).
- All timestamps are `timestamp(3)` in UTC; `created_at` everywhere, `updated_at` on mutable rows.
- Every project-owned table has `project_id`, so authorization filters on one column (ADR-0008).
- Tokens are never stored. Only `HMAC-SHA256(token, TOKEN_PEPPER)` is kept, in `token_hash`.

## Entity overview

```
anonymous_sessions 1─* projects 1─* project_access_tokens
                              ├─* uploaded_files 1─* requirements
                              ├─* requirements 1─* requirement_items
                              │                └─* generations ──(regenerated_from_id)──> generations
                              ├─* generations 1─* test_cases (produced by)
                              │               1─* test_cases (superseded by)
                              ├─* test_cases 1─* test_steps
                              └─* export_history
```

## Tables

| Table                    | Purpose                                                    | Notable columns                                                                                                                                                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `anonymous_sessions`     | Browser session that owns projects                         | `token_hash` (unique), `last_seen_at`, `expires_at`, `revoked_at`                                                                                                                                                                                                                               |
| `project_session_access` | Which sessions may open which projects (Phase 2, ADR-0016) | PK (`session_id`, `project_id`), `granted_via` (`CREATOR` / `ACCESS_LINK`), `access_token_id` (set exactly for `ACCESS_LINK`), `last_accessed_at` (dashboard "recent")                                                                                                                          |
| `projects`               | Workspace                                                  | `owner_session_id`, `output_language` (EN default), `test_case_seq`, `requirement_seq`                                                                                                                                                                                                          |
| `project_access_tokens`  | Recovery/share link per project                            | `token_hash` (unique), `revoked_at`, `last_used_at`                                                                                                                                                                                                                                             |
| `uploaded_files`         | Uploaded PDF/DOCX/TXT metadata                             | `storage_key` (unique), `sha256`, `size_bytes`, `page_count`, `retain_until`, `deleted_at`                                                                                                                                                                                                      |
| `requirements`           | One requirement document or manual entry                   | `source_type`, `content` (normalized text), `content_hash`, `uploaded_file_id` (unique: one file = one requirement, ADR-0020)                                                                                                                                                                   |
| `requirement_items`      | Individual requirement statements                          | `code` (`REQ-001`, unique per project, including soft-deleted rows), `content`, `heading`, `source_page`, `order_index`, `deleted_at` (ADR-0018)                                                                                                                                                |
| `generations`            | One AI generation run                                      | `status`, `output_language`, `provider`, `model_name`, `prompt_version`, `rules_version`, `requirement_snapshot`, `requirement_hash`, `analysis_result`, `validation_warnings`, `error_code`, `error_message`, `attempt_count`, token usage, `started_at`, `finished_at`, `regenerated_from_id` |
| `test_cases`             | Generated / reviewed test case                             | `test_case_code` (unique per project), `test_type`, `priority`, `status`, `assumptions`, `source_references`, `is_edited`, `approved_at`, soft-delete columns                                                                                                                                   |
| `test_steps`             | Ordered steps of a test case                               | `step_number` (>= 1, unique per case)                                                                                                                                                                                                                                                           |
| `export_history`         | Export jobs and files                                      | `format`, `status`, `filters`, `storage_key`, `expires_at`                                                                                                                                                                                                                                      |

### Enums

| Enum                     | Values                                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `SourceType`             | MANUAL, PDF, DOCX, TXT                                                                                                        |
| `GenerationStatus`       | PENDING, PROCESSING, REVIEW_REQUIRED, COMPLETED, FAILED                                                                       |
| `TestType`               | POSITIVE, NEGATIVE, BOUNDARY_VALUE, EQUIVALENCE_PARTITION, INPUT_VALIDATION, FUNCTIONAL, UI, DECISION_TABLE, STATE_TRANSITION |
| `Priority`               | CRITICAL, HIGH, MEDIUM, LOW                                                                                                   |
| `TestCaseStatus`         | DRAFT, APPROVED, REJECTED                                                                                                     |
| `TestCaseDeletionReason` | SUPERSEDED, USER_DELETED                                                                                                      |
| `OutputLanguage`         | EN, TH                                                                                                                        |
| `ExportFormat`           | XLSX, CSV, JSON                                                                                                               |
| `JobStatus`              | PENDING, PROCESSING, COMPLETED, FAILED (exports)                                                                              |
| `AccessGrant`            | CREATOR, ACCESS_LINK                                                                                                          |

Adding an enum value needs a migration. `packages/shared-types` mirrors these and a unit test checks parity.

## Delete rules

| Relation                                     | On delete | Why                                                                                            |
| -------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------- |
| project -> all project-owned rows            | CASCADE   | Deleting a project removes all its data                                                        |
| anonymous_session -> projects                | SET NULL  | Project survives (still reachable via access link)                                             |
| requirement -> generations                   | SET NULL  | History kept; `requirement_snapshot` preserves the input                                       |
| requirement -> requirement_items             | CASCADE   | Items belong to their requirement                                                              |
| uploaded_file -> requirements                | NO ACTION | An upload in use cannot be deleted alone (composite FK, ADR-0023); retention only soft-deletes |
| generation -> test_cases (produced by)       | RESTRICT  | A generation with test cases cannot be deleted directly                                        |
| generation -> test_cases (superseded by)     | SET NULL  |                                                                                                |
| generation -> generations (regenerated from) | SET NULL  |                                                                                                |
| test_case -> test_steps                      | CASCADE   |                                                                                                |
| session -> project_session_access            | CASCADE   | Expired sessions are cleaned up (ADR-0022)                                                     |
| project -> project_session_access            | CASCADE   |                                                                                                |
| access link -> project_session_access        | CASCADE   | Rows granted by a link go with it; re-issue deletes them                                       |

Phase 2 migration (`20261130155508_phase2_access_and_items`) also adds, by hand: partial index
`requirement_items_live_requirement_order_idx` (`requirement_id`, `order_index`) WHERE
`deleted_at IS NULL`; check `requirement_items_source_page_positive_chk` (`source_page` NULL or

> = 1); check `project_session_access_grant_consistent_chk` (`access_token_id` set exactly when
> `granted_via = ACCESS_LINK`). Covered by `apps/api/test/db/phase2.db.test.ts`.

Code review migration (`20261215134124_review_fixes_integrity`, ADR-0023):

- Composite FKs: `project_session_access (access_token_id, project_id)` ->
  `project_access_tokens (id, project_id)` (CASCADE), and `requirements (uploaded_file_id,
project_id)` -> `uploaded_files (id, project_id)` (NO ACTION: an upload in use cannot be
  deleted alone; a project delete removes both). One upload = one requirement is now the
  unique index `(uploaded_file_id, project_id)`.
- Partial unique index `project_access_tokens_one_active_per_project_key` on `project_id`
  WHERE `revoked_at IS NULL`. Before creating it, the migration revokes all but the newest
  active link per project and deletes the grants of the links it revoked.
- Backfill: a `CREATOR` grant for every project whose owner session still exists.

Project deletion with generations and test cases was tested against RESTRICT (Postgres
processes the cascade before checking) and works: see `apps/api/test/db/schema.db.test.ts`.

## Constraints Prisma cannot express (hand-written SQL)

| Name                                         | Rule                                                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `generations_one_active_per_requirement_key` | Partial UNIQUE (`requirement_id`) WHERE status IN (PENDING, PROCESSING). Quota "1 active generation per requirement" is enforced by the DB, race-free. |
| `test_cases_live_project_code_idx`           | Partial index (`project_id`, `test_case_code`) WHERE `deleted_at IS NULL`, for listing live cases                                                      |
| `projects_sequences_non_negative_chk`        | `test_case_seq >= 0 AND requirement_seq >= 0`                                                                                                          |
| `test_steps_step_number_positive_chk`        | `step_number >= 1`                                                                                                                                     |
| `test_cases_soft_delete_consistent_chk`      | `deleted_at` and `deletion_reason` are set together; `superseded_by_generation_id` is set exactly when the reason is SUPERSEDED                        |
| `test_cases_approved_at_consistent_chk`      | `approved_at` is set exactly when `status = APPROVED`                                                                                                  |

`prisma migrate diff` reports no drift with these in place (checked in CI). If a later
migration is generated, review it to make sure it does not drop them.

## Sequential codes

`TC-0001` and `REQ-001` codes come from counters on `projects`, incremented atomically
inside the transaction that inserts the rows:

```sql
UPDATE projects SET test_case_seq = test_case_seq + $n WHERE id = $project RETURNING test_case_seq;
```

The returned value is the last number of the reserved block. Counters never go down, and
soft-deleted cases keep their codes, so codes are never reused (ADR-0010). The unique
constraint `(project_id, test_case_code)` backs this up.

## Regeneration (save-time transaction, Phase 4)

1. Validate AI output (hard rules). If invalid or empty: generation -> FAILED, nothing else changes.
2. Reserve N codes (counter update above).
3. Supersede old drafts of the same requirement:

   ```sql
   UPDATE test_cases tc
   SET deleted_at = now(), deletion_reason = 'SUPERSEDED', superseded_by_generation_id = $new
   FROM generations g
   WHERE tc.generation_id = g.id
     AND g.requirement_id = $requirement AND g.id <> $new
     AND tc.project_id = $project
     AND tc.status = 'DRAFT' AND tc.is_edited = false AND tc.deleted_at IS NULL;
   ```

4. Insert new test cases and steps.
5. Generation -> REVIEW_REQUIRED. Earlier generations of that requirement with no live drafts left -> COMPLETED (ADR-0007).

## Generation status rules (ADR-0007)

```
PENDING -> PROCESSING -> REVIEW_REQUIRED -> COMPLETED
                    \-> FAILED (error, or zero valid cases)
FAILED -> PENDING (retry, attempt_count + 1)
```

`REVIEW_REQUIRED -> COMPLETED` when no row matches
`generation_id = $g AND status = 'DRAFT' AND deleted_at IS NULL`.

## JSON columns

| Column                            | Shape (defined by the AI contract, Phase 3)                                             |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| `generations.analysis_result`     | Requirement analysis output from the AI engine                                          |
| `generations.validation_warnings` | Array of soft warnings `{ code, message, test_case_code? }`                             |
| `test_cases.assumptions`          | Array of strings (default `[]`)                                                         |
| `test_cases.source_references`    | Array of requirement item codes / quotes, e.g. `[{ "code": "REQ-001" }]` (default `[]`) |
| `export_history.filters`          | Export filters (status, types, ...)                                                     |

## Anonymous sessions (ADR-0008, ADR-0014)

`anonymous_sessions.expires_at` is set from `SESSION_TTL_DAYS` (default 90 days) when the
session is issued, and the cookie gets the same max-age. A session past `expires_at` or
with `revoked_at` set is rejected. Projects of an expired session stay in the database
(`owner_session_id` is kept until the session row is deleted, then SET NULL) and are still
reachable through their access link. The column is indexed for cleanup.

## Test case review actions (ADR-0013)

| Action                                       | `status` | `approved_at` | `is_edited` |
| -------------------------------------------- | -------- | ------------- | ----------- |
| Approve (`POST /api/test-cases/:id/approve`) | APPROVED | `now()`       | unchanged   |
| Reject (`POST /api/test-cases/:id/reject`)   | REJECTED | `NULL`        | unchanged   |

`test_cases_approved_at_consistent_chk` enforces the `approved_at` column in both cases.

## Retention

Cleanup jobs (Phase 2/5) delete files and mark rows using `uploaded_files.retain_until`
(30 days) and `export_history.expires_at` (7 days). Both columns are indexed.

## Tests

`pnpm --filter @testpilot/api test:db` recreates `<db>_test`, applies all migrations with
`prisma migrate deploy` and checks every rule above.
