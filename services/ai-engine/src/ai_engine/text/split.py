"""Deterministic requirement splitter (ADR-0018). No LLM.

Turns normalized text into requirement items using document structure only:

* Headings: markdown headings (``# Title``), and short numbered or plain lines that
  introduce deeper content (``1. Login`` followed by ``1.1 ...`` or bullets or text).
  Headings are not items; each item records the nearest heading above it.
* Items: bulleted lines (``-``, ``*``, ``•``, ...), numbered lines (``1.``, ``1.2``,
  ``(3)``, ``ก.``), requirement-id lines (``FR-01 ...``) and remaining paragraph lines.
* Continuation lines: an indented line continues the previous item. (Lines wrapped by
  a PDF layout are already re-joined during extraction, using line geometry.)

The user reviews and edits the result before it is saved, so the rules favour being
predictable over being clever.
"""

from __future__ import annotations

import bisect
import re
from dataclasses import dataclass
from typing import Literal

from ai_engine.text.normalize import normalize_text

SourceKind = Literal["manual", "txt", "docx", "pdf"]

_MD_HEADING = re.compile(r"^#{1,6}\s+(?P<text>.+)$")
_BULLET = re.compile(
    "^[-*\u2022\u25cf\u25cb\u25e6\u25aa\u25ab\u2023\u2043\u2013\u2014]\\s+(?P<text>.+)$"
)
_NUMBERED = re.compile(r"^(?P<num>\d{1,3}(?:\.\d{1,3})*)[.)]?\s+(?P<text>\S.*)$")
_PAREN_NUMBER = re.compile(r"^\((?P<num>\d{1,3}|[a-z]|[ก-ฮ])\)\s+(?P<text>\S.*)$")
_LETTER = re.compile(r"^(?P<num>[a-z]|[ก-ฮ])[.)]\s+(?P<text>\S.*)$")
_REQ_ID = re.compile(r"^(?P<num>[A-Z]{1,6}[-_ ]?\d{1,5}(?:\.\d+)*)[:.)]?\s+(?P<text>\S.*)$")
_SENTENCE_END = re.compile("[.!?\u3002:;)\\]\"'\u201d\u2019]$")

HEADING_MAX_CHARS = 80


@dataclass
class Item:
    content: str
    heading: str | None
    source_page: int | None
    start: int


@dataclass
class _Line:
    text: str
    raw: str
    start: int  # offset in the normalized text
    kind: Literal["blank", "md_heading", "bullet", "numbered", "req_id", "text"]
    depth: int = 0  # numbering depth: "1" -> 1, "1.2" -> 2
    body: str = ""  # text without the bullet marker


def _classify(raw: str, start: int) -> _Line:
    text = raw.strip()
    if not text:
        return _Line(text, raw, start, "blank")
    if m := _MD_HEADING.match(text):
        return _Line(text, raw, start, "md_heading", body=m["text"].strip())
    if m := _BULLET.match(text):
        return _Line(text, raw, start, "bullet", body=m["text"].strip())
    if m := _REQ_ID.match(text):
        return _Line(text, raw, start, "req_id", body=text)
    if m := _NUMBERED.match(text):
        return _Line(text, raw, start, "numbered", depth=m["num"].count(".") + 1, body=text)
    if m := _PAREN_NUMBER.match(text) or _LETTER.match(text):
        return _Line(text, raw, start, "numbered", depth=9, body=text)
    return _Line(text, raw, start, "text", body=text)


def _next_content(lines: list[_Line], index: int) -> _Line | None:
    for line in lines[index + 1 :]:
        if line.kind != "blank":
            return line
    return None


def _is_heading(lines: list[_Line], index: int) -> bool:
    line = lines[index]
    if line.kind == "md_heading":
        return True
    if line.raw[:1] in (" ", "\t"):
        return False  # indented lines continue an item
    if line.kind not in ("numbered", "text"):
        return False
    if len(line.text) > HEADING_MAX_CHARS or _SENTENCE_END.search(line.text):
        return False
    following = _next_content(lines, index)
    if following is None:
        return False
    if line.kind == "numbered":
        # "1. Login" followed by "1.1 ...", bullets or plain text introduces a section;
        # followed by "2. ..." (same or shallower depth) it is just a list item.
        if following.kind == "numbered":
            return following.depth > line.depth
        return following.kind in ("bullet", "req_id", "text")
    # Plain short line: a title when followed by a list, or by a blank line then content.
    if following.kind in ("bullet", "numbered", "req_id", "md_heading"):
        return True
    return index + 1 < len(lines) and lines[index + 1].kind == "blank"


def split_requirements(
    text: str,
    source: SourceKind = "manual",
    page_starts: list[int] | None = None,
) -> tuple[str, list[Item]]:
    """Returns the normalized text and its items. ``page_starts`` are offsets (in the
    normalized text) where each PDF page begins; used to fill ``source_page``."""
    normalized = normalize_text(text)
    lines: list[_Line] = []
    offset = 0
    for raw in normalized.split("\n"):
        lines.append(_classify(raw, offset))
        offset += len(raw) + 1

    items: list[Item] = []
    heading: str | None = None
    current: Item | None = None

    for index, line in enumerate(lines):
        if line.kind == "blank":
            current = None
            continue
        if _is_heading(lines, index):
            heading = line.body if line.kind == "md_heading" else line.text
            current = None
            continue
        if current is not None and line.kind == "text" and line.raw[:1] in (" ", "\t"):
            # The author broke the line on purpose, so keep a space (unlike PDF wraps).
            current.content = f"{current.content} {line.text}"
        else:
            current = Item(content=line.body, heading=heading, source_page=None, start=line.start)
            items.append(current)

    if page_starts:
        for item in items:
            item.source_page = bisect.bisect_right(page_starts, item.start) or 1
    return normalized, items
