# System architecture

## Components

```
Browser
  │  same-origin /api/* (session cookie, first-party)
  ▼
apps/web  (Next.js 16, React 19, Tailwind 4, shadcn/ui, TanStack Query, axios)
  │  rewrite /api/* -> API_INTERNAL_URL
  ▼
apps/api  (NestJS 12, REST + Swagger)  ──► PostgreSQL 18 (Prisma 7)
  │  enqueue (BullMQ, job id = generation id)
  ▼
Redis 8
  ▲
  │  consume
apps/api worker process (same codebase, src/worker.ts)
  │  HTTP + timeout + retry
  ▼
services/ai-engine (FastAPI, Pydantic v2, Python 3.13)  ──► LLM provider API
```

| Component            | Responsibility                                                    | Talks to                             |
| -------------------- | ----------------------------------------------------------------- | ------------------------------------ |
| `apps/web`           | UI, polling generation status, forms                              | API only, through the `/api` rewrite |
| `apps/api` (HTTP)    | Validation, access control, persistence, export                   | Postgres, Redis (enqueue)            |
| `apps/api` (worker)  | Runs generation jobs, validates AI output, saves results          | Redis, Postgres, AI engine           |
| `services/ai-engine` | Text extraction, requirement analysis, QA Rules Engine, LLM calls | LLM provider only                    |
| PostgreSQL           | System of record                                                  |                                      |
| Redis                | BullMQ queues; later rate limiting                                |                                      |

## Rules that hold across phases

- The AI engine is stateless: no Redis, no database (ADR-0001).
- LLM credentials (`LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`) are read only by the AI engine.
  The API env schema has no `LLM_*` keys (unit-tested).
- The browser never calls the API origin directly, so there is no CORS and cookies are first-party.
- Project data is authorized by session or project access token, never by UUID alone (ADR-0008).
- AI output is validated in NestJS before it is stored (ADR-0003, ADR-0005).

## Repository layout

```
apps/
  api/            NestJS API + worker (src/main.ts, src/worker.ts), Vitest tests
  web/            Next.js app
services/
  ai-engine/      FastAPI service (uv project)
packages/
  shared-types/   Domain enums and shared TS types (mirrors Prisma enums)
  shared-schemas/ AI contract (JSON Schema from Pydantic, generated TS) - Phase 3
prisma/           schema.prisma and migrations
docs/             Architecture, database, API, AI pipeline, roadmap, decision log
.github/workflows CI
```

## Runtime and tooling

| Item               | Version                                                   |
| ------------------ | --------------------------------------------------------- |
| Node               | 26.13.0 (pinned with pnpm `devEngines.runtime`, `.nvmrc`) |
| pnpm               | 10.34.9 (`packageManager`)                                |
| TypeScript         | 5.9                                                       |
| Next.js / React    | 16.4.6 / 19.3                                             |
| NestJS             | 12.6 (`@nestjs/bullmq` 12.0, `@nestjs/swagger` 12.1)      |
| Prisma             | 7.10.1 with `@prisma/adapter-pg`                          |
| BullMQ             | 5.x                                                       |
| PostgreSQL / Redis | 18.7 / 8.4 (Docker images)                                |
| Python             | 3.13, uv, FastAPI, Pydantic v2                            |

## Local environment

- `docker compose up -d --wait` starts Postgres (host port 5433) and Redis (6379).
  Port 5433 avoids clashing with a locally installed PostgreSQL service.
- `docker compose --profile app up -d --build --wait` also runs migrate, api, worker,
  ai-engine and web in containers.
- Apps can run on the host with hot reload: `pnpm dev` (web + api), `pnpm --filter @testpilot/api dev:worker`,
  `uv run uvicorn ai_engine.main:app --reload` in `services/ai-engine`.

## Health checks

| Endpoint                  | Checks                                                                    |
| ------------------------- | ------------------------------------------------------------------------- |
| `GET /api/health` (API)   | Postgres `SELECT 1`, Redis `PING`; 200 when both are up, 503 otherwise    |
| `GET /health` (AI engine) | Process up; reports whether LLM settings are present (never their values) |

## Security baseline (Phase 1)

- `helmet` headers on the API, `x-powered-by` disabled on API and web.
- Env validated at startup with Zod (`apps/api/src/config/env.ts`); `TOKEN_PEPPER` must be >= 32 characters.
- Containers run as non-root users.
- `.env` is git-ignored and excluded from Docker build contexts.
