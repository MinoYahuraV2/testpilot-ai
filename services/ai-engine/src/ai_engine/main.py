"""FastAPI application.

Stateless by design (ADR-0001): called by the NestJS API/worker over HTTP, never
reads Redis and never writes the database. Request content is never logged.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ai_engine import __version__
from ai_engine.config import Settings, get_settings
from ai_engine.extract import ExtractionError, FileKind, extract, sweep_temp_files
from ai_engine.text.normalize import normalize_text
from ai_engine.text.split import SourceKind, split_requirements


@asynccontextmanager
async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
    sweep_temp_files()
    yield


app = FastAPI(
    title="TestPilot AI Engine",
    version=__version__,
    docs_url="/docs",
    redoc_url=None,
    lifespan=_lifespan,
)


class ErrorBody(BaseModel):
    code: str
    message: str
    details: dict = Field(default_factory=dict)


class ErrorResponse(BaseModel):
    error: ErrorBody


@app.exception_handler(ExtractionError)
def _extraction_error(_request: Request, error: ExtractionError) -> JSONResponse:
    body = ErrorResponse(
        error=ErrorBody(code=error.code, message=error.message, details=error.details)
    )
    return JSONResponse(status_code=error.status, content=body.model_dump())


class HealthResponse(BaseModel):
    status: Literal["ok"]
    version: str
    llm_provider: str
    llm_configured: bool
    pdftotext_available: bool


@app.get("/health", response_model=HealthResponse, tags=["health"])
def health(settings: Annotated[Settings, Depends(get_settings)]) -> HealthResponse:
    # Liveness only: reports whether settings are present, never their values.
    return HealthResponse(
        status="ok",
        version=__version__,
        llm_provider=settings.llm_provider,
        llm_configured=settings.llm_configured,
        pdftotext_available=settings.pdftotext_available,
    )


class ItemOut(BaseModel):
    content: str
    heading: str | None
    source_page: int | None


class SplitResponse(BaseModel):
    text: str
    items: list[ItemOut]


class ExtractResponse(SplitResponse):
    page_count: int | None


class SplitRequest(BaseModel):
    text: str = Field(min_length=1)
    source: SourceKind = "manual"
    page_starts: list[int] | None = None


def _split(text: str, source: SourceKind, page_starts: list[int] | None) -> SplitResponse:
    normalized, items = split_requirements(text, source, page_starts)
    return SplitResponse(
        text=normalized,
        items=[
            ItemOut(content=i.content, heading=i.heading, source_page=i.source_page) for i in items
        ],
    )


@app.post(
    "/split",
    response_model=SplitResponse,
    responses={413: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    tags=["text"],
)
def split(
    body: SplitRequest, settings: Annotated[Settings, Depends(get_settings)]
) -> SplitResponse:
    """Normalizes text and splits it into requirement items (deterministic, no LLM)."""
    if len(body.text) > settings.split_max_chars:
        raise ExtractionError("FILE_TOO_LARGE", "Text is too long")
    result = _split(body.text, body.source, body.page_starts)
    if not result.items:
        raise ExtractionError("NO_EXTRACTABLE_TEXT", "The text contains no requirements")
    return result


#: The API sends one requirement content plus content and heading per item, and allows
#: at most 1,000 items per requirement (packages/api-contract MAX_ITEMS_PER_REQUIREMENT).
MAX_ITEMS_PER_REQUIREMENT = 1000
NORMALIZE_MAX_TEXTS = 1 + 2 * MAX_ITEMS_PER_REQUIREMENT


class NormalizeRequest(BaseModel):
    texts: list[str] = Field(max_length=NORMALIZE_MAX_TEXTS)


class NormalizeResponse(BaseModel):
    texts: list[str]


@app.post(
    "/normalize",
    response_model=NormalizeResponse,
    responses={413: {"model": ErrorResponse}},
    tags=["text"],
)
def normalize(
    body: NormalizeRequest, settings: Annotated[Settings, Depends(get_settings)]
) -> NormalizeResponse:
    """Applies the same clean-up as /split to edited text and items before they are saved."""
    if sum(len(text) for text in body.texts) > settings.normalize_max_chars:
        raise ExtractionError("FILE_TOO_LARGE", "Text is too long")
    return NormalizeResponse(texts=[normalize_text(text) for text in body.texts])


@app.post(
    "/extract",
    response_model=ExtractResponse,
    responses={
        413: {"model": ErrorResponse},
        415: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
    tags=["text"],
)
async def extract_file(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    kind: Annotated[FileKind, Query(alias="type")],
    max_pages: Annotated[int, Query(ge=1, le=10_000)] = 50,
) -> ExtractResponse:
    """Extracts text from the raw file bytes in the request body, then splits it."""
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > settings.extract_max_bytes:
        raise ExtractionError("FILE_TOO_LARGE", "The file is too large")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > settings.extract_max_bytes:
            raise ExtractionError("FILE_TOO_LARGE", "The file is too large")
    if not data:
        raise ExtractionError("NO_EXTRACTABLE_TEXT", "The file is empty")

    # Parsing is CPU/IO bound: keep it off the event loop.
    extracted = await run_in_threadpool(extract, bytes(data), kind, settings, max_pages)
    source: SourceKind = kind
    result = _split(extracted.text, source, extracted.page_starts)
    return ExtractResponse(text=result.text, items=result.items, page_count=extracted.page_count)
