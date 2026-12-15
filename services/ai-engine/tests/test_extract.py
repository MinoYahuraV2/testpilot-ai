"""Extraction tests.

Document fixtures are discovered automatically from tests/fixtures/documents/: every
``<name>.pdf|.docx|.txt`` with a ``<name>.<ext>.expected.txt`` is checked, so real
sample documents can be dropped in later (see tests/fixtures/README.md).
"""

from __future__ import annotations

import io
import re
import unicodedata
import zipfile
from pathlib import Path

import pytest
from pypdf import PdfReader, PdfWriter

from ai_engine.config import Settings
from ai_engine.extract import ExtractionError, extract, sniff_kind
from ai_engine.text.split import split_requirements

DOCS = Path(__file__).parent / "fixtures" / "documents"
SETTINGS = Settings()
KINDS = {".pdf": "pdf", ".docx": "docx", ".txt": "txt"}

FIXTURES = sorted(
    path
    for path in DOCS.iterdir()
    if path.suffix in KINDS and (DOCS / f"{path.name}.expected.txt").exists()
)


def squash(text: str) -> str:
    """Whitespace-insensitive form: layout decides line breaks, not the content."""
    return re.sub(r"\s+", "", unicodedata.normalize("NFC", text))


def run(path: Path):
    return extract(path.read_bytes(), KINDS[path.suffix], SETTINGS, max_pdf_pages=50)


@pytest.fixture(scope="module", autouse=True)
def _needs_pdftotext() -> None:
    assert SETTINGS.pdftotext_available, (
        "Poppler pdftotext is required (apt install poppler-utils, or set PDFTOTEXT_PATH)"
    )


def test_fixtures_exist() -> None:
    names = {path.name for path in FIXTURES}
    assert {
        "thai_requirements.docx",
        "thai_word_sarabun.pdf",
        "thai_libreoffice_noto.pdf",
        "mixed_th_en.docx",
        "mixed_th_en.pdf",
        "thai_tis620.txt",
    } <= names


@pytest.mark.parametrize("path", FIXTURES, ids=lambda p: p.name)
def test_extracts_exact_characters(path: Path) -> None:
    """AC7: every character matches the expected text after NFC (whitespace aside)."""
    expected = (DOCS / f"{path.name}.expected.txt").read_text(encoding="utf-8")
    result = run(path)
    assert squash(result.text) == squash(expected)
    assert not any(0xE000 <= ord(ch) <= 0xF8FF for ch in result.text), "PUA glyph left"
    assert "\u0e4d\u0e32" not in result.text, "sara am not recombined"
    assert all(ch in "\n\t" or unicodedata.category(ch) != "Cc" for ch in result.text)
    assert unicodedata.is_normalized("NFC", result.text)


@pytest.mark.parametrize(
    "path",
    [p for p in FIXTURES if (DOCS / f"{p.name}.expected-items.txt").exists()],
    ids=lambda p: p.name,
)
def test_splits_into_expected_items(path: Path) -> None:
    expected = [
        line
        for line in (DOCS / f"{path.name}.expected-items.txt").read_text("utf-8").split("\n")
        if line
    ]
    result = run(path)
    _, items = split_requirements(result.text, KINDS[path.suffix], result.page_starts)
    got = [item.content for item in items]
    if path.suffix == ".pdf":
        # A PDF line wrapped at a space between two Thai words loses that space (ADR-0019).
        assert [squash(i) for i in got] == [squash(e) for e in expected]
    else:
        assert got == expected


def test_thai_words_known_to_break() -> None:
    text = run(DOCS / "thai_libreoffice_noto.pdf").text
    for word in ["ที่", "ชื่อ", "ซื้อ", "ผู้ใช้", "ปุ่ม", "คำสั่ง", "จำนวน", "ต่ำ", "น้ำหนัก", "ล็อก", "การ์ด"]:
        assert word in text, word


def test_pdf_reports_pages_and_item_pages() -> None:
    result = run(DOCS / "thai_word_sarabun.pdf")
    assert result.page_count == 2
    _, items = split_requirements(result.text, "pdf", result.page_starts)
    assert items[0].source_page == 1
    assert items[-1].source_page == 2


# ----------------------------------------------------------------------------- limits


def _pdf_with_pages(count: int) -> bytes:
    source = PdfReader(DOCS / "thai_libreoffice_noto.pdf")
    writer = PdfWriter()
    for _ in range(count):
        writer.add_page(source.pages[0])
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def test_page_limit_boundary() -> None:
    assert extract(_pdf_with_pages(50), "pdf", SETTINGS, 50).page_count == 50
    with pytest.raises(ExtractionError) as error:
        extract(_pdf_with_pages(51), "pdf", SETTINGS, 50)
    assert error.value.code == "TOO_MANY_PAGES"
    assert error.value.details == {"pageCount": 51, "limit": 50}


def _encrypted(user_password: str) -> bytes:
    writer = PdfWriter(clone_from=DOCS / "mixed_th_en.pdf")
    writer.encrypt(user_password=user_password, owner_password="owner-secret")  # noqa: S106
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def test_password_protected_pdf_is_rejected() -> None:
    with pytest.raises(ExtractionError) as error:
        extract(_encrypted("user-secret"), "pdf", SETTINGS, 50)
    assert error.value.code == "ENCRYPTED_FILE"


def test_owner_password_only_pdf_is_read() -> None:
    assert "FR-05" in extract(_encrypted(""), "pdf", SETTINGS, 50).text


def test_owner_password_only_fixture_extracts_exactly() -> None:
    """D1: a permissions-restricted PDF that opens without a password is accepted."""
    data = (DOCS.parent / "limits" / "owner_only.pdf").read_bytes()
    assert PdfReader(io.BytesIO(data)).is_encrypted
    expected = (DOCS / "mixed_th_en.pdf.expected.txt").read_text(encoding="utf-8")
    assert squash(extract(data, "pdf", SETTINGS, 50).text) == squash(expected)


def test_pdf_without_text_layer_is_rejected() -> None:
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    buffer = io.BytesIO()
    writer.write(buffer)
    with pytest.raises(ExtractionError) as error:
        extract(buffer.getvalue(), "pdf", SETTINGS, 50)
    assert error.value.code == "NO_EXTRACTABLE_TEXT"


def test_corrupt_pdf_is_rejected() -> None:
    with pytest.raises(ExtractionError) as error:
        extract(b"%PDF-1.7\nthis is not a pdf", "pdf", SETTINGS, 50)
    assert error.value.code == "CORRUPT_FILE"


@pytest.mark.parametrize(
    ("data", "declared"),
    [
        (b"MZ\x90\x00\x03\x00\x00\x00 executable", "pdf"),  # .exe renamed .pdf
        (b"plain text", "pdf"),
        ((DOCS / "mixed_th_en.pdf").read_bytes(), "docx"),
        ((DOCS / "mixed_th_en.docx").read_bytes(), "txt"),
        (b"\x00\x01\x02binary\x00", "txt"),
    ],
)
def test_content_must_match_declared_type(data: bytes, declared: str) -> None:
    with pytest.raises(ExtractionError) as error:
        extract(data, declared, SETTINGS, 50)  # type: ignore[arg-type]
    assert error.value.code == "UNSUPPORTED_FILE_TYPE"
    assert error.value.status == 415


def test_zip_that_is_not_docx_is_rejected() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("hello.txt", "hi")
    with pytest.raises(ExtractionError) as error:
        extract(buffer.getvalue(), "docx", SETTINGS, 50)
    assert error.value.code == "UNSUPPORTED_FILE_TYPE"


def test_docx_zip_bomb_is_rejected() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        with zipfile.ZipFile(DOCS / "mixed_th_en.docx") as source:
            for entry in source.infolist():
                archive.writestr(entry, source.read(entry))
        with archive.open("word/media/bomb.bin", "w", force_zip64=True) as handle:
            chunk = b"\x00" * (1024 * 1024)
            for _ in range(101):
                handle.write(chunk)
    assert len(buffer.getvalue()) < 2 * 1024 * 1024
    with pytest.raises(ExtractionError) as error:
        extract(buffer.getvalue(), "docx", SETTINGS, 50)
    assert error.value.code == "ARCHIVE_EXPANSION_TOO_LARGE"
    assert error.value.status == 413


# ----------------------------------------------------------------------------- TXT


@pytest.mark.parametrize(
    "data",
    [
        "ผู้ใช้ค้นหาสินค้าได้".encode(),
        b"\xef\xbb\xbf" + "ผู้ใช้ค้นหาสินค้าได้".encode(),
        "ผู้ใช้ค้นหาสินค้าได้".encode("utf-16"),  # with BOM
        "ผู้ใช้ค้นหาสินค้าได้".encode("utf-16-be").join([b"\xfe\xff", b""]),
        "ผู้ใช้ค้นหาสินค้าได้".encode("cp874"),
    ],
    ids=["utf8", "utf8-bom", "utf16-le-bom", "utf16-be-bom", "tis620"],
)
def test_txt_encodings(data: bytes) -> None:
    assert extract(data, "txt", SETTINGS, 50).text == "ผู้ใช้ค้นหาสินค้าได้"


def test_non_thai_legacy_encoding_is_rejected() -> None:
    with pytest.raises(ExtractionError) as error:
        extract("Café crème brûlée".encode("latin-1"), "txt", SETTINGS, 50)
    assert error.value.code == "UNSUPPORTED_ENCODING"


def test_sniff_kind() -> None:
    assert sniff_kind(b"%PDF-1.4") == "pdf"
    assert sniff_kind(b"PK\x03\x04....") == "docx"
    assert sniff_kind(b"hello") == "txt"
    assert sniff_kind(b"\x00\x00binary") is None


# ----------------------------------------------------------------------------- M6, temp files


def test_pdftotext_output_is_capped() -> None:
    capped = Settings(pdftotext_max_output_bytes=100)
    with pytest.raises(ExtractionError) as error:
        extract((DOCS / "thai_word_sarabun.pdf").read_bytes(), "pdf", capped, 50)
    assert error.value.code == "FILE_TOO_LARGE"


def test_pdftotext_timeout_is_enforced() -> None:
    slow = Settings(extract_timeout_seconds=0)
    with pytest.raises(ExtractionError) as error:
        extract((DOCS / "thai_word_sarabun.pdf").read_bytes(), "pdf", slow, 50)
    assert error.value.code == "CORRUPT_FILE"
    assert "too long" in error.value.message


def test_no_temp_files_are_left_behind_and_old_ones_are_swept(tmp_path, monkeypatch) -> None:
    import os
    import tempfile
    import time

    from ai_engine.extract import TEMP_PREFIX, sweep_temp_files

    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    extract((DOCS / "mixed_th_en.pdf").read_bytes(), "pdf", SETTINGS, 50)
    assert list(tmp_path.glob(f"{TEMP_PREFIX}*")) == []

    stale = tmp_path / f"{TEMP_PREFIX}stale.pdf"
    fresh = tmp_path / f"{TEMP_PREFIX}fresh.pdf"
    stale.write_bytes(b"x")
    fresh.write_bytes(b"x")
    old = time.time() - 7200
    os.utime(stale, (old, old))
    assert sweep_temp_files() == 1
    assert not stale.exists() and fresh.exists()
