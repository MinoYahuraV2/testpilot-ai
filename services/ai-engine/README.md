# AI engine

Stateless FastAPI service (Python 3.13, uv). Phase 1 exposes only `GET /health`.
Phase 3 adds requirement analysis, the QA Rules Engine and LLM calls.

```powershell
uv sync                      # create .venv and install deps
uv run uvicorn ai_engine.main:app --reload --port 8000
uv run ruff check . ; uv run ruff format --check .
uv run pytest
```

Environment: `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` (server side only).
