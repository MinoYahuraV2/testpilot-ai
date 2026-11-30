# Development roadmap

| Phase                           | Scope                                                                                                                                 | Status            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1 Foundation                    | Git, pnpm monorepo, Next.js, NestJS, PostgreSQL, Prisma schema + migration, Redis, Docker Compose, env, AI engine `/health`, CI, docs | Done, awaiting QA |
| 2 Core app                      | Anonymous session + access links, projects, requirements (manual + upload), file storage, retention jobs                              | Not started       |
| 3 AI engine prototype           | Extraction (incl. Thai PDF), requirement splitting, QA Rules Engine, LLM client, Pydantic contract -> JSON Schema                     | Not started       |
| 4 AI integration                | Generation endpoints, BullMQ worker -> AI engine, validation, save transaction, regeneration, quotas                                  | Not started       |
| 5 Test case management + export | Review/edit/approve/reject UI, XLSX/CSV/JSON export (CSV with UTF-8 BOM)                                                              | Not started       |
| 6 Testing                       | E2E tests, load on limits, security review                                                                                            | Not started       |

## Notes carried forward

- Phase 2: uploads go through the Next.js rewrite; check request-size handling for 10 MB files.
- Phase 2: pick a Thai-capable font for the UI (`next/font` currently loads Latin subsets only).
- Phase 4: REJECTED cases are sent to the LLM as negative context (ADR-0010).
- Phase 4: BullMQ lock duration must exceed `AI_ENGINE_TIMEOUT_MS` (ADR-0001).
- Phase 5: CSV export starts with a UTF-8 BOM (ADR-0004).
