"""FastAPI application.

Stateless by design (ADR-0001): called by the NestJS worker over HTTP, never
reads Redis and never writes the database.
"""

from typing import Annotated, Literal

from fastapi import Depends, FastAPI
from pydantic import BaseModel

from ai_engine import __version__
from ai_engine.config import Settings, get_settings

app = FastAPI(
    title="TestPilot AI Engine",
    version=__version__,
    docs_url="/docs",
    redoc_url=None,
)


class HealthResponse(BaseModel):
    status: Literal["ok"]
    version: str
    llm_provider: str
    llm_configured: bool


@app.get("/health", response_model=HealthResponse, tags=["health"])
def health(settings: Annotated[Settings, Depends(get_settings)]) -> HealthResponse:
    # Liveness only: reports whether LLM settings are present, never their values.
    return HealthResponse(
        status="ok",
        version=__version__,
        llm_provider=settings.llm_provider,
        llm_configured=settings.llm_configured,
    )
