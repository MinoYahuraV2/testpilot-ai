"""Text clean-up shared by every source (manual text, PDF, DOCX, TXT).

NFC alone does not repair Thai text coming out of PDFs and old documents, so this module
also fixes the known Thai problems (ADR-0019):

* Private Use Area glyphs (U+F700-U+F71A) that some Thai fonts use for shifted tone
  marks and vowels are mapped back to the real characters.
* Sara am written as nikhahit + sara aa (U+0E4D U+0E32) is recombined into U+0E33,
  also when a tone mark sits between or before them.
* A tone mark stored before the upper/lower vowel it sits on is moved after the vowel
  (the order NFC does not fix, because Thai vowels have combining class 0).
* Doubled identical marks are collapsed.

It also removes control/invisible characters, normalizes line endings and collapses
runs of spaces and blank lines. Thai spaces are meaningful (phrase breaks) and are kept;
a leading indent is kept as one space (it marks a continuation line).
"""

from __future__ import annotations

import re
import unicodedata

# Thai PUA glyph -> standard code point (convention used by Windows/Mac Thai fonts).
_THAI_PUA = {
    0xF700: 0x0E10,  # tho than without lower tail
    0xF701: 0x0E34,
    0xF702: 0x0E35,
    0xF703: 0x0E36,
    0xF704: 0x0E37,
    0xF705: 0x0E48,
    0xF706: 0x0E49,
    0xF707: 0x0E4A,
    0xF708: 0x0E4B,
    0xF709: 0x0E4C,
    0xF70A: 0x0E48,
    0xF70B: 0x0E49,
    0xF70C: 0x0E4A,
    0xF70D: 0x0E4B,
    0xF70E: 0x0E4C,
    0xF70F: 0x0E0D,  # yo ying without lower tail
    0xF710: 0x0E31,
    0xF711: 0x0E4D,
    0xF712: 0x0E47,
    0xF713: 0x0E48,
    0xF714: 0x0E49,
    0xF715: 0x0E4A,
    0xF716: 0x0E4B,
    0xF717: 0x0E4C,
    0xF718: 0x0E38,
    0xF719: 0x0E39,
    0xF71A: 0x0E3A,
}

# Invisible characters that only cause trouble downstream (BOM, ZWSP, soft hyphen, word joiner).
_INVISIBLE = {0xFEFF: None, 0x200B: None, 0x00AD: None, 0x2060: None}

_TRANSLATE = {**_THAI_PUA, **_INVISIBLE}

_TONE = "\u0e48-\u0e4b"  # mai ek .. mai chattawa
_UPPER_LOWER_VOWEL = "\u0e31\u0e34-\u0e3a"  # mai han akat, sara i..ii, sara u..uu, phinthu
_MARKS = "\u0e31\u0e34-\u0e3a\u0e47-\u0e4e"

_SARA_AM_TONE_INSIDE = re.compile(f"\u0e4d([{_TONE}])\u0e32")  # nikhahit, tone, sara aa
_SARA_AM_TONE_BEFORE = re.compile(f"([{_TONE}])\u0e4d\u0e32")  # tone, nikhahit, sara aa
_SARA_AM_PLAIN = re.compile("\u0e4d\u0e32")
_TONE_BEFORE_VOWEL = re.compile(f"([{_TONE}\u0e4c])([{_UPPER_LOWER_VOWEL}])")
_DOUBLED_MARK = re.compile(f"([{_MARKS}])\\1+")

_SPACES = re.compile(r"[ \t\u00a0\u2000-\u200a\u202f\u205f\u3000]+")
_BLANK_LINES = re.compile(r"\n{3,}")


def _strip_controls(text: str) -> str:
    return "".join(
        ch for ch in text if ch in "\n\t" or unicodedata.category(ch) not in ("Cc", "Cs", "Co")
    )


def _fix_thai_once(text: str) -> str:
    # Collapse duplicates first: "่่ิ" would otherwise only half-reorder (review finding M7).
    text = _DOUBLED_MARK.sub("\\1", text)
    text = _SARA_AM_TONE_INSIDE.sub("\\1\u0e33", text)
    text = _SARA_AM_TONE_BEFORE.sub("\\1\u0e33", text)
    text = _SARA_AM_PLAIN.sub("\u0e33", text)
    text = _TONE_BEFORE_VOWEL.sub("\\2\\1", text)
    return _DOUBLED_MARK.sub("\\1", text)


def fix_thai(text: str) -> str:
    """Repeats the repairs until nothing changes, so normalize_text is idempotent.
    Each pass only moves marks forward or removes them, so this ends quickly; the cap is
    a safety net for pathological input."""
    for _ in range(8):
        fixed = _fix_thai_once(text)
        if fixed == text:
            return fixed
        text = fixed
    return text


def normalize_text(text: str) -> str:
    """Idempotent clean-up; the output is what the API stores and counts."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\f", "\n")
    text = text.translate(_TRANSLATE)
    text = _strip_controls(text)
    text = unicodedata.normalize("NFC", text)
    text = fix_thai(text)
    # Runs of spaces become one space; a leading indent is kept as a single space
    # because it marks a continuation line for the splitter.
    lines = [_SPACES.sub(" ", line).rstrip() for line in text.split("\n")]
    lines = ["" if not line.strip() else line for line in lines]
    text = "\n".join(lines)
    text = _BLANK_LINES.sub("\n\n", text)
    return text.strip()


def is_thai(ch: str) -> bool:
    return "\u0e00" <= ch <= "\u0e7f"


def join_wrapped(left: str, right: str) -> str:
    """Joins a line wrapped by a PDF layout. Thai words have no spaces, so a wrap between
    two Thai characters is joined directly; anything else gets one space."""
    if not left:
        return right
    if not right:
        return left
    if is_thai(left[-1]) and is_thai(right[0]):
        return left + right
    return f"{left} {right}"
