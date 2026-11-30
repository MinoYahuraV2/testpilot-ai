"""Generate the document fixtures used by the extraction tests.

Writes into tests/fixtures/documents/:
  thai_requirements.docx           TH Sarabun New, Thai only
  mixed_th_en.docx                 Noto Sans Thai, Thai + English
  thai_requirements_noto.docx      intermediate for the LibreOffice PDF (not committed)
  thai_tis620.txt                  Thai text encoded as TIS-620 / Windows-874
  <fixture>.expected.txt           expected extracted text (UTF-8, NFC) for every fixture
  <fixture>.expected-items.txt     expected requirement items, one per line

PDFs are produced from the DOCX files by two exporters (run separately):
  export_with_word.ps1        -> thai_word_sarabun.pdf      (Microsoft Word, TH Sarabun New)
  export_with_libreoffice.ps1 -> thai_libreoffice_noto.pdf, mixed_th_en.pdf
                                 (LibreOffice, Noto Sans Thai)

Usage (from services/ai-engine):  uv run python tests/fixtures/_tools/make_fixtures.py
"""

from __future__ import annotations

import unicodedata
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn
from docx.shared import Pt

OUT = Path(__file__).resolve().parents[1] / "documents"

# Words chosen to exercise Thai extraction problems: tone mark + upper vowel
# (ที่ ชื่อ ซื้อ นี้ ยิ้ม), tone mark + lower vowel (ผู้ ปุ่ม), sara am with and
# without tone marks (คำ จำนวน ต่ำ น้ำ), maitaikhu (ล็อก), thanthakhat (การ์ด).
THAI_LINES = [
    "ข้อกำหนดระบบลงทะเบียนและสั่งซื้อ",
    "1. การลงทะเบียนผู้ใช้",
    "1.1 ผู้ใช้ต้องกรอกชื่อ นามสกุล และอีเมลที่ถูกต้อง",
    "1.2 รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร และไม่เกิน 64 ตัวอักษร",
    "1.3 ระบบต้องแสดงข้อความแจ้งเตือนเมื่อกรอกข้อมูลไม่ครบ",
    "2. การสั่งซื้อสินค้า",
    "- ผู้ใช้สามารถสั่งซื้อสินค้าได้ครั้งละไม่เกิน 10 ชิ้น",
    "- ปุ่มยืนยันจะใช้งานได้เมื่อเลือกสินค้าอย่างน้อย 1 ชิ้น",
    "- ค่าจัดส่งคิดตามน้ำหนัก ไม่ต่ำกว่า 50 บาท",
    "- ระบบต้องแสดงจำนวนเงินที่ต้องชำระทั้งหมดก่อนยืนยันคำสั่งซื้อ",
    "3. การชำระเงิน",
    "ผู้ใช้ชำระเงินด้วยบัตรเครดิตหรือการ์ดเดบิตได้ และระบบต้องส่งอีเมลยืนยันภายใน 1 นาที",
    "หากชำระเงินไม่สำเร็จ 3 ครั้ง บัญชีจะถูกล็อกชั่วคราว 15 นาที",
]

MIXED_LINES = [
    "Login Requirements ข้อกำหนดการเข้าสู่ระบบ",
    "FR-01 The user must log in with email and password",
    "FR-02 ผู้ใช้ต้องเข้าสู่ระบบด้วยอีเมลและรหัสผ่าน",
    "FR-03 After 5 failed attempts the account is locked for 15 minutes (บัญชีจะถูกล็อก 15 นาที)",
    "FR-04 ปุ่ม Forgot password ต้องส่งลิงก์รีเซ็ตไปยังอีเมลภายใน 1 นาที",
    "FR-05 The session expires after 30 minutes of inactivity",
]

TIS620_LINES = [
    "ข้อกำหนดการค้นหาสินค้า",
    "- ผู้ใช้ค้นหาสินค้าด้วยชื่อหรือรหัสสินค้าได้",
    "- คำค้นหาต้องมีความยาวไม่ต่ำกว่า 2 ตัวอักษร",
    "- ระบบแสดงผลลัพธ์ไม่เกิน 20 รายการต่อหน้า",
]


def _set_run_font(run, font: str, size_pt: int) -> None:
    """Thai is a complex script in Word: set the cs font/size, not only ascii/hAnsi."""
    run.font.name = font
    run.font.size = Pt(size_pt)
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    for attr in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rfonts.set(qn(attr), font)
    szcs = rpr.find(qn("w:szCs"))
    if szcs is None:
        szcs = rpr.makeelement(qn("w:szCs"), {})
        rpr.append(szcs)
    szcs.set(qn("w:val"), str(size_pt * 2))
    lang = rpr.find(qn("w:lang"))
    if lang is None:
        lang = rpr.makeelement(qn("w:lang"), {})
        rpr.append(lang)
    lang.set(qn("w:bidi"), "th-TH")


def write_docx(path: Path, lines: list[str], font: str, size_pt: int) -> None:
    doc = Document()
    for line in lines:
        paragraph = doc.add_paragraph()
        _set_run_font(paragraph.add_run(line), font, size_pt)
    # Fixed metadata so regenerating does not create noisy diffs.
    doc.core_properties.author = "TestPilot fixtures"
    doc.core_properties.title = path.stem
    doc.save(path)


HEADINGS = {
    THAI_LINES[0],
    THAI_LINES[1],
    THAI_LINES[5],
    THAI_LINES[10],
    MIXED_LINES[0],
    TIS620_LINES[0],
}


def _items(lines: list[str]) -> list[str]:
    """Expected requirement items: every non-heading line, bullet marker removed."""
    return [line.removeprefix("- ") for line in lines if line not in HEADINGS]


def write_expected(name: str, lines: list[str]) -> None:
    for suffix, content in (("expected.txt", lines), ("expected-items.txt", _items(lines))):
        text = "\n".join(unicodedata.normalize("NFC", line) for line in content) + "\n"
        (OUT / f"{name}.{suffix}").write_text(text, encoding="utf-8", newline="\n")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)

    write_docx(OUT / "thai_requirements.docx", THAI_LINES, "TH Sarabun New", 16)
    write_docx(OUT / "thai_requirements_noto.docx", THAI_LINES, "Noto Sans Thai", 12)
    write_docx(OUT / "mixed_th_en.docx", MIXED_LINES, "Noto Sans Thai", 12)

    tis = "\r\n".join(TIS620_LINES) + "\r\n"
    (OUT / "thai_tis620.txt").write_bytes(tis.encode("cp874"))

    for name, lines in [
        ("thai_requirements.docx", THAI_LINES),
        ("thai_word_sarabun.pdf", THAI_LINES),
        ("thai_libreoffice_noto.pdf", THAI_LINES),
        ("mixed_th_en.docx", MIXED_LINES),
        ("mixed_th_en.pdf", MIXED_LINES),
        ("thai_tis620.txt", TIS620_LINES),
    ]:
        write_expected(name, lines)
    print(f"Fixtures written to {OUT}")


if __name__ == "__main__":
    main()
