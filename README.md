# TestPilot AI

Web app that turns software requirements (text, PDF, DOCX, TXT) into structured,
human-reviewed test cases, and exports them to XLSX, CSV or JSON.

Status: **Phase 1 (foundation)**. Only health endpoints exist so far. See
[docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md).

## Prerequisites

- [pnpm](https://pnpm.io) 10 (`npm install -g @pnpm/exe@10` on Windows, or corepack).
  pnpm downloads the project's Node version (26.13.0) automatically.
- Docker Desktop
- [uv](https://docs.astral.sh/uv/) and Python 3.13 (for the AI engine)

## Quick start

```powershell
Copy-Item .env.example .env          # macOS/Linux: cp .env.example .env
# Set TOKEN_PEPPER in .env to a random value (command in the file).

pnpm install                         # also generates the Prisma client and builds shared packages
pnpm infra:up                        # Postgres on localhost:5433, Redis on localhost:6379
pnpm db:deploy                       # apply migrations
pnpm dev                             # web on :3000, api on :3001
```

- Web: http://localhost:3000 (shows API, database and Redis status)
- API health: http://localhost:3001/api/health
- Swagger UI: http://localhost:3001/api/docs

Optional:

```powershell
pnpm --filter @testpilot/api dev:worker                           # BullMQ worker
cd services/ai-engine; uv sync; uv run uvicorn ai_engine.main:app --reload --port 8000
```

Full stack in containers:

```powershell
docker compose --profile app up -d --build --wait
```

## Commands

| Command                                       | What it does                                                                                                                                                                                                                                                       |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm lint` / `pnpm typecheck` / `pnpm build` | All workspace packages                                                                                                                                                                                                                                             |
| `pnpm format` / `pnpm format:check`           | Prettier                                                                                                                                                                                                                                                           |
| `pnpm db:validate`                            | Validate `prisma/schema.prisma`                                                                                                                                                                                                                                    |
| `pnpm db:migrate`                             | Create/apply a migration in development                                                                                                                                                                                                                            |
| `pnpm db:deploy`                              | Apply migrations                                                                                                                                                                                                                                                   |
| `pnpm --filter @testpilot/api test`           | API unit tests (no infra needed)                                                                                                                                                                                                                                   |
| `pnpm --filter @testpilot/api test:e2e`       | API HTTP tests. Needs `pnpm infra:up` **and the AI engine running** at `AI_ENGINE_URL` (default `http://localhost:8000`): `cd services/ai-engine; uv run uvicorn ai_engine.main:app --port 8000`. PDF tests also need Poppler (see `services/ai-engine/README.md`) |
| `pnpm --filter @testpilot/api test:db`        | Schema integration tests on a throwaway `<db>_test` database                                                                                                                                                                                                       |
| `uv run ruff check .`, `uv run pytest`        | AI engine checks (in `services/ai-engine`)                                                                                                                                                                                                                         |

## Repository layout

```
apps/api            NestJS API and BullMQ worker
apps/web            Next.js web app
services/ai-engine  FastAPI AI engine
packages/           shared-types, shared-schemas
prisma/             Prisma schema and migrations
docs/               Architecture, database, API, AI pipeline, roadmap, decisions
```

## Documentation

- [System architecture](docs/SYSTEM_ARCHITECTURE.md)
- [Database design](docs/DATABASE_DESIGN.md)
- [API specification](docs/API_SPECIFICATION.md)
- [AI pipeline](docs/AI_PIPELINE.md)
- [Decision log](docs/DECISIONS.md)

## Security

Never commit `.env` or secrets. LLM credentials are used only by the AI engine.
