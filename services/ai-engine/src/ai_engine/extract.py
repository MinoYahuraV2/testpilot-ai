"""Stateless text extraction from uploaded files (ADR-0019).

* PDF: pypdf checks structure, encryption and page count; Poppler ``pdftotext`` extracts
  the text. Poppler honours /ActualText, which LibreOffice uses for shaped Thai glyphs;
  pypdf, pdfminer and PDFium do not (see docs/DECISIONS.md, ADR-0019).
* DOCX: python-docx, paragraphs and table rows in document order, after zip-bomb checks.
* TXT: UTF-8 (with/without BOM), UTF-16 with BOM, fallback TIS-620 / Windows-874.

Nothing is written to disk except a private temp file for pdftotext, removed afterwards.
"""

from __future__ import annotations

import contextlib
import io
import os
import re
import statistics
import subprocess
import tempfile
import zipfile
from dataclasses import dataclass
from typing import Literal

from docx import Document
from docx.table import Table
from docx.text.paragraph import Paragraph
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from ai_engine.config import Settings
from ai_engine.text.normalize import join_wrapped, normalize_text

FileKind = Literal["pdf", "docx", "txt"]

#: A PDF line continues the previous one when their gap is below this share of the
#: document's typical paragraph gap (measured: wraps ~0.2-0.55, paragraphs 1.0).
WRAP_GAP_RATIO = 0.7
#: Paragraph gaps smaller than this share of the line height mean "no paragraph
#: spacing", where wraps and breaks look the same and lines are left alone.
WRAP_MIN_PARAGRAPH_GAP = 0.3

ErrorCode = Literal[
    "UNSUPPORTED_FILE_TYPE",
    "FILE_TOO_LARGE",
    "TOO_MANY_PAGES",
    "ENCRYPTED_FILE",
    "NO_EXTRACTABLE_TEXT",
    "CORRUPT_FILE",
    "UNSUPPORTED_ENCODING",
]

_STATUS: dict[str, int] = {
    "UNSUPPORTED_FILE_TYPE": 415,
    "FILE_TOO_LARGE": 413,
}


class ExtractionError(Exception):
    def __init__(self, code: ErrorCode, message: str, details: dict | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}

    @property
    def status(self) -> int:
        return _STATUS.get(self.code, 422)


@dataclass
class Extracted:
    text: str
    page_count: int | None
    #: Offsets in ``text`` where each PDF page starts (PDF only).
    page_starts: list[int] | None


def sniff_kind(data: bytes) -> FileKind | None:
    """Detects the real type from content (never trust the file name)."""
    if data[:1024].lstrip(b"\x00\t\n\r ").startswith(b"%PDF-"):
        return "pdf"
    if data.startswith(b"PK\x03\x04"):
        return "docx"
    if b"\x00" not in data[:8192] or data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return "txt"
    return None


def extract(data: bytes, kind: FileKind, settings: Settings, max_pdf_pages: int) -> Extracted:
    actual = sniff_kind(data)
    if actual != kind:
        raise ExtractionError(
            "UNSUPPORTED_FILE_TYPE",
            f"The file content is not a valid {kind.upper()} file",
            {"declared": kind, "detected": actual},
        )
    if kind == "pdf":
        result = _extract_pdf(data, settings, max_pdf_pages)
    elif kind == "docx":
        result = _extract_docx(data, settings)
    else:
        result = Extracted(normalize_text(_decode_txt(data)), None, None)
    if not any(ch.isalnum() for ch in result.text):
        raise ExtractionError("NO_EXTRACTABLE_TEXT", "No text could be extracted from the file")
    return result


# ----------------------------------------------------------------------------- PDF


def _extract_pdf(data: bytes, settings: Settings, max_pages: int) -> Extracted:
    try:
        reader = PdfReader(io.BytesIO(data), strict=False)
        # Files with only an owner password open with an empty user password.
        if reader.is_encrypted and not reader.decrypt(""):
            raise ExtractionError("ENCRYPTED_FILE", "The PDF is password protected")
        page_count = len(reader.pages)
    except ExtractionError:
        raise
    except (PdfReadError, ValueError, KeyError, TypeError, OSError) as error:
        raise ExtractionError("CORRUPT_FILE", "The PDF file is damaged or unreadable") from error
    if page_count > max_pages:
        raise ExtractionError(
            "TOO_MANY_PAGES",
            f"The PDF has {page_count} pages; the limit is {max_pages}",
            {"pageCount": page_count, "limit": max_pages},
        )

    plain = _run_pdftotext(data, settings, layout=False)
    boxes = _line_boxes(_run_pdftotext(data, settings, layout=True))
    raw_pages = plain.split("\f")
    while raw_pages and not raw_pages[-1].strip():
        raw_pages.pop()  # pdftotext ends with a form feed
    paragraph_gap = _typical_gap(boxes)
    pages = [
        normalize_text(_join_wrapped_lines(page, boxes[i] if i < len(boxes) else [], paragraph_gap))
        for i, page in enumerate(raw_pages)
    ]
    text, starts, offset = [], [], 0
    for page in pages:
        starts.append(offset)
        text.append(page)
        offset += len(page) + 2  # joined with a blank line
    joined = "\n\n".join(text)
    # Empty pages produce consecutive separators; normalize once more and keep offsets valid.
    if normalize_text(joined) != joined:
        joined = normalize_text(joined)
        starts = _recompute_starts(pages, joined)
    return Extracted(joined, page_count, starts)


_PAGE = re.compile(r"<page\b.*?</page>", re.S)
_LINE = re.compile(r'<line xMin="[\d.]+" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)"')


def _line_boxes(bbox_html: str) -> list[list[tuple[float, float]]]:
    """(yMin, yMax) of every text line, per page, from ``pdftotext -bbox-layout``."""
    return [
        [(float(y0), float(y1)) for y0, y1 in _LINE.findall(page)]
        for page in _PAGE.findall(bbox_html)
    ]


def _typical_gap(boxes: list[list[tuple[float, float]]]) -> float | None:
    gaps = [
        page[i][0] - page[i - 1][1]
        for page in boxes
        for i in range(1, len(page))
        if page[i][0] >= page[i - 1][1]
    ]
    return statistics.median(gaps) if gaps else None


def _join_wrapped_lines(
    page_text: str, boxes: list[tuple[float, float]], paragraph_gap: float | None
) -> str:
    """Joins lines that a PDF layout wrapped. A line continues the previous one when the
    vertical gap between them is clearly smaller than the document's usual gap between
    paragraphs. Without paragraph spacing (or if line counts disagree) lines are kept."""
    lines = [line for line in page_text.split("\n") if line.strip()]
    if paragraph_gap is None or len(lines) != len(boxes) or len(lines) < 2:
        return "\n".join(lines)
    heights = sorted(y1 - y0 for y0, y1 in boxes)
    line_height = heights[len(heights) // 2]
    if paragraph_gap < WRAP_MIN_PARAGRAPH_GAP * line_height:
        return "\n".join(lines)  # no paragraph spacing: cannot tell wraps from breaks
    out = [lines[0].strip()]
    for i in range(1, len(lines)):
        gap = boxes[i][0] - boxes[i - 1][1]
        if 0 <= gap < WRAP_GAP_RATIO * paragraph_gap:
            out[-1] = join_wrapped(out[-1], lines[i].strip())
        else:
            out.append(lines[i].strip())
    return "\n".join(out)


def _recompute_starts(pages: list[str], joined: str) -> list[int]:
    starts, cursor = [], 0
    for page in pages:
        index = joined.find(page, cursor) if page else cursor
        starts.append(max(index, cursor))
        cursor = max(index, cursor) + len(page)
    return starts


def _run_pdftotext(data: bytes, settings: Settings, *, layout: bool) -> str:
    fd, path = tempfile.mkstemp(suffix=".pdf", prefix="tp-extract-")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        completed = subprocess.run(  # noqa: S603 - fixed argv, no shell
            [
                settings.pdftotext_path,
                "-q",
                *(["-bbox-layout"] if layout else []),
                "-enc",
                "UTF-8",
                "-eol",
                "unix",
                path,
                "-",
            ],
            capture_output=True,
            timeout=settings.extract_timeout_seconds,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise ExtractionError("CORRUPT_FILE", "The PDF took too long to process") from error
    finally:
        with contextlib.suppress(OSError):
            os.unlink(path)
    if completed.returncode != 0:
        raise ExtractionError("CORRUPT_FILE", "The PDF file is damaged or unreadable")
    return completed.stdout.decode("utf-8", errors="replace")


# ----------------------------------------------------------------------------- DOCX


def _check_zip(data: bytes, settings: Settings) -> None:
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as error:
        raise ExtractionError("CORRUPT_FILE", "The DOCX file is damaged or unreadable") from error
    with archive:
        entries = archive.infolist()
        names = {entry.filename for entry in entries}
        if "[Content_Types].xml" not in names or "word/document.xml" not in names:
            raise ExtractionError(
                "UNSUPPORTED_FILE_TYPE",
                "The file content is not a valid DOCX file",
                {"declared": "docx", "detected": "zip"},
            )
        if len(entries) > settings.docx_max_entries:
            raise ExtractionError("CORRUPT_FILE", "The DOCX file has too many parts")
        total = sum(entry.file_size for entry in entries)
        if total > settings.docx_max_uncompressed_bytes:
            raise ExtractionError(
                "FILE_TOO_LARGE",
                "The DOCX file expands to more data than allowed",
                {"uncompressedBytes": total, "limit": settings.docx_max_uncompressed_bytes},
            )


def _extract_docx(data: bytes, settings: Settings) -> Extracted:
    _check_zip(data, settings)
    try:
        document = Document(io.BytesIO(data))
    except Exception as error:  # python-docx raises many types for bad input
        raise ExtractionError("CORRUPT_FILE", "The DOCX file is damaged or unreadable") from error
    lines: list[str] = []
    for block in document.iter_inner_content():
        if isinstance(block, Paragraph):
            lines.append(block.text.replace("\n", " ").replace("\t", " "))
        elif isinstance(block, Table):
            for row in block.rows:
                cells: list[str] = []
                for cell in row.cells:
                    value = " ".join(cell.text.split())
                    if value and (not cells or cells[-1] != value):  # merged cells repeat
                        cells.append(value)
                if cells:
                    lines.append(" | ".join(cells))
    return Extracted(normalize_text("\n".join(lines)), None, None)


# ----------------------------------------------------------------------------- TXT


def _decode_txt(data: bytes) -> str:
    if data.startswith(b"\xef\xbb\xbf"):
        return _strict(data[3:], "utf-8")
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return _strict(data, "utf-16")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        pass
    # Legacy Thai text: TIS-620 is a subset of Windows-874 (cp874).
    try:
        text = data.decode("cp874")
    except UnicodeDecodeError as error:
        raise _encoding_error() from error
    if not _plausible_thai(text):
        raise _encoding_error()
    return text


_THAI_MARK = re.compile("[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]")


def _plausible_thai(text: str) -> bool:
    """Other legacy encodings (e.g. Latin-1 accents) also decode as cp874, but then Thai
    vowel/tone marks land after non-Thai letters, which real Thai text never does."""
    for match in _THAI_MARK.finditer(text):
        index = match.start()
        if index == 0 or not ("\u0e01" <= text[index - 1] <= "\u0e4e"):
            return False
    return any("\u0e01" <= ch <= "\u0e2e" for ch in text)


def _strict(data: bytes, encoding: str) -> str:
    try:
        return data.decode(encoding)
    except UnicodeDecodeError as error:
        raise _encoding_error() from error


def _encoding_error() -> ExtractionError:
    return ExtractionError(
        "UNSUPPORTED_ENCODING",
        "Text files must be UTF-8, UTF-16 (with BOM) or TIS-620",
    )
