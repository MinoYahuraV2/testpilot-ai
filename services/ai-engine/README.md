# AI engine

Stateless FastAPI service (Python 3.13, uv). It never reads Redis or writes the database
(ADR-0001); the NestJS API calls it over HTTP.

| Endpoint                                         | Purpose                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------- |
| `GET /health`                                    | Liveness; reports whether LLM settings and `pdftotext` are present              |
| `POST /extract?type=pdf\|docx\|txt&max_pages=50` | Raw file bytes in the body; returns normalized text, items and page count       |
| `POST /split`                                    | `{ text, source? }`; normalizes and splits text into requirement items (no LLM) |
| `POST /normalize`                                | `{ texts: [...] }`; the same clean-up for edited text before it is saved        |

PDF extraction needs Poppler `pdftotext` (ADR-0019): `apt install poppler-utils` (the Docker
image includes it), or on Windows download Poppler and set `PDFTOTEXT_PATH` to `pdftotext.exe`.

```powershell
uv sync                      # create .venv and install deps
uv run uvicorn ai_engine.main:app --reload --port 8000
uv run ruff check . ; uv run ruff format --check .
uv run pytest
```

Environment: `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` (server side only), `PDFTOTEXT_PATH`.
Test fixtures and how to add real sample documents: `tests/fixtures/README.md`.
