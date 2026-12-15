"""Text clean-up shared by every source (manual text, PDF, DOCX, TXT).

NFC alone does not repair Thai text coming out of PDFs and old documents, so this module
also fixes the known Thai problems (ADR-0019):

* Private Use Area glyphs (U+F700-U+F71A) that some Thai fonts use for shifted tone
  marks and vowels are mapped back to the real characters.
* Every run of combining marks is put into one canonical order in a single pass: upper
  and lower vowels, then mai taikhu, then tone marks, then the other signs. This moves
  a tone mark stored before its vowel (which NFC does not fix, because most Thai vowels
  have combining class 0) and drops repeated marks.
* Sara am written as nikhahit + sara aa (U+0E4D U+0E32) is recombined into U+0E33,
  also when tone marks sit between or before them.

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

#: Thai combining marks: mai han akat, sara i..phinthu, mai taikhu..yamakkan.
_MARKS = "\u0e31\u0e34-\u0e3a\u0e47-\u0e4e"

# A cluster is a run of Thai combining marks, optionally followed by sara aa (U+0E32).
_CLUSTER = re.compile(f"([{_MARKS}]+)(\u0e32?)")
_NIKHAHIT = "\u0e4d"
_SARA_AM = "\u0e33"


def _mark_rank(ch: str) -> tuple[int, int]:
    """Canonical position of a mark within its cluster: upper/lower vowels, then mai
    taikhu, then tone marks, then thanthakhat/nikhahit/yamakkan. Ties are broken by the
    Unicode combining class, so the result is already in NFC order."""
    if ch == "\u0e31" or "\u0e34" <= ch <= "\u0e3a":
        rank = 0
    elif ch == "\u0e47":
        rank = 1
    elif "\u0e48" <= ch <= "\u0e4b":
        rank = 2
    else:
        rank = 3
    return rank, unicodedata.combining(ch)


def _canonical_cluster(match: re.Match[str]) -> str:
    marks, aa = match.group(1), match.group(2)
    tail = aa
    if aa and _NIKHAHIT in marks:
        # nikhahit + sara aa, in any order with tone marks, is sara am (U+0E33).
        marks = marks.replace(_NIKHAHIT, "")
        tail = _SARA_AM
    unique = dict.fromkeys(marks)  # drop repeated marks, keep first occurrence order
    return "".join(sorted(unique, key=_mark_rank)) + tail


_SPACES = re.compile(r"[ \t\u00a0\u2000-\u200a\u202f\u205f\u3000]+")
_BLANK_LINES = re.compile(r"\n{3,}")


def _strip_controls(text: str) -> str:
    return "".join(
        ch for ch in text if ch in "\n\t" or unicodedata.category(ch) not in ("Cc", "Cs", "Co")
    )


def fix_thai(text: str) -> str:
    """Puts every cluster of Thai marks into one canonical order in a single pass
    (review finding M7). Idempotent: a canonical cluster is a sorted, duplicate-free mark
    run followed by nothing, sara aa without nikhahit, or sara am; none of these change
    when processed again, and clusters never merge because they are separated by base
    characters that the function does not remove."""
    return _CLUSTER.sub(_canonical_cluster, text)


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
