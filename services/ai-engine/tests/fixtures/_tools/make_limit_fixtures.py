"""Generate PDFs used by the API upload-limit tests (tests/fixtures/limits/).

  pages_50.pdf    50 pages with text (accepted)
  pages_51.pdf    51 pages (rejected: TOO_MANY_PAGES)
  encrypted.pdf   needs a user password (rejected: ENCRYPTED_FILE)
  owner_only.pdf  owner password only, opens without one (accepted, ADR-0024)
  scanned.pdf     one page without a text layer (rejected: NO_EXTRACTABLE_TEXT)
  zip_bomb.docx   valid DOCX plus a part that inflates to 101 MB
                  (rejected: ARCHIVE_EXPANSION_TOO_LARGE)

Usage (from services/ai-engine):  uv run python tests/fixtures/_tools/make_limit_fixtures.py
"""

from __future__ import annotations

import zipfile
from pathlib import Path

from pypdf import PdfReader, PdfWriter

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "documents" / "mixed_th_en.pdf"
DOCX = ROOT / "documents" / "mixed_th_en.docx"
OUT = ROOT / "limits"


def pages(count: int, path: Path) -> None:
    page = PdfReader(SOURCE).pages[0]
    writer = PdfWriter()
    for _ in range(count):
        writer.add_page(page)
    writer.write(path)


def owner_only() -> None:
    writer = PdfWriter(clone_from=SOURCE)
    writer.encrypt(user_password="", owner_password="fixture-owner")  # noqa: S106
    writer.write(OUT / "owner_only.pdf")


def main() -> None:
    OUT.mkdir(exist_ok=True)
    pages(50, OUT / "pages_50.pdf")
    pages(51, OUT / "pages_51.pdf")

    writer = PdfWriter(clone_from=SOURCE)
    writer.encrypt(user_password="fixture-user", owner_password="fixture-owner")  # noqa: S106
    writer.write(OUT / "encrypted.pdf")
    owner_only()

    blank = PdfWriter()
    blank.add_blank_page(width=595, height=842)
    blank.write(OUT / "scanned.pdf")

    with (
        zipfile.ZipFile(OUT / "zip_bomb.docx", "w", zipfile.ZIP_DEFLATED) as bomb,
        zipfile.ZipFile(DOCX) as source,
    ):
        for entry in source.infolist():
            bomb.writestr(entry, source.read(entry))
        with bomb.open("word/media/bomb.bin", "w", force_zip64=True) as handle:
            chunk = b"\x00" * (1024 * 1024)
            for _ in range(101):
                handle.write(chunk)
    print(f"Limit fixtures written to {OUT}")


if __name__ == "__main__":
    main()
