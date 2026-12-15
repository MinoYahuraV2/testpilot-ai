import unicodedata

import pytest

from ai_engine.text.normalize import join_wrapped, normalize_text


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        # nikhahit + sara aa -> sara am
        ("\u0e04\u0e4d\u0e32", "คำ"),
        # tone between nikhahit and sara aa: น ํ ้ า -> น ้ ำ  (น้ำ)
        ("\u0e19\u0e4d\u0e49\u0e32", "น้ำ"),
        # tone before nikhahit + sara aa: ต ่ ํ า -> ต ่ ำ  (ต่ำ)
        ("\u0e15\u0e48\u0e4d\u0e32", "ต่ำ"),
        # tone mark stored before the upper vowel: ท ่ ี -> ท ี ่ (ที่)
        ("\u0e17\u0e48\u0e35", "ที่"),
        # tone before lower vowel: ป ่ ุ ม -> ปุ่ม
        ("\u0e1b\u0e48\u0e38\u0e21", "ปุ่ม"),
        # doubled marks collapse
        ("\u0e19\u0e35\u0e49\u0e49", "นี้"),
        # PUA glyphs (Windows Thai fonts): ป + PUA sara i + PUA mai ek + น -> ปิ่น
        ("\u0e1b\uf701\uf70a\u0e19", "ปิ่น"),
        # PUA shifted mai tho over sara ii: ช + ื + PUA tone + อ -> ชื่อ
        ("\u0e0a\u0e37\uf70a\u0e2d", "ชื่อ"),
    ],
)
def test_fixes_thai_mark_problems(raw: str, expected: str) -> None:
    assert normalize_text(raw) == expected


def test_applies_nfc() -> None:
    decomposed = "Cafe\u0301"
    assert normalize_text(decomposed) == unicodedata.normalize("NFC", decomposed) == "Café"


def test_removes_controls_and_invisible_characters() -> None:
    text = "\ufeffA\u200bB\u00adC\x00D\x07E\tF\u2060G"
    assert normalize_text(text) == "ABCDE FG"


def test_normalizes_whitespace_but_keeps_thai_phrase_spaces() -> None:
    text = "  ผู้ใช้ต้องกรอกชื่อ   นามสกุล\u00a0และอีเมล  \r\n\r\n\r\n\r\nบรรทัดใหม่\r\n    ต่อ\r"
    assert normalize_text(text) == "ผู้ใช้ต้องกรอกชื่อ นามสกุล และอีเมล\n\nบรรทัดใหม่\n ต่อ"


def test_is_idempotent() -> None:
    samples = ["\u0e19\u0e4d\u0e49\u0e32  x\r\n\n\n\ny", "ที่นี่ คำ น้ำ ปิ่น", ""]
    for sample in samples:
        once = normalize_text(sample)
        assert normalize_text(once) == once


@pytest.mark.parametrize(
    ("left", "right", "joined"),
    [
        ("รหัสผ่านต้อง", "มีความยาว", "รหัสผ่านต้องมีความยาว"),  # Thai-Thai: no space
        ("not more than 64", "ตัวอักษร", "not more than 64 ตัวอักษร"),
        ("The user must", "log in", "The user must log in"),
        ("", "x", "x"),
    ],
)
def test_join_wrapped(left: str, right: str, joined: str) -> None:
    assert join_wrapped(left, right) == joined


def test_duplicated_tone_marks_before_a_vowel_are_fixed_in_one_pass() -> None:
    # Reproduction from code review (M7): ? + mai ek + mai ek + sara i.
    raw = "\u0e01\u0e48\u0e48\u0e34"
    once = normalize_text(raw)
    assert once == "\u0e01\u0e34\u0e48"  # ???
    assert normalize_text(once) == once


def test_idempotent_on_random_thai_mark_sequences() -> None:
    """Property test: normalize(normalize(x)) == normalize(x) for 20,000 random strings
    built from Thai consonants, vowels, tone marks, sara am parts, PUA glyphs and spaces."""
    import random

    alphabet = (
        [chr(c) for c in range(0x0E01, 0x0E2F)]  # consonants
        + [chr(c) for c in range(0x0E30, 0x0E3B)]  # vowels incl. upper/lower
        + [chr(c) for c in range(0x0E40, 0x0E4F)]  # leading vowels, tone marks, signs
        + ["\u0e4d\u0e32", "\uf70a", "\uf701", "\uf713", " ", "\n", "\t", "a", "1", "\u200b"]
    )
    rng = random.Random(20261215)  # noqa: S311 - fixed seed for a reproducible test
    for _ in range(20_000):
        sample = "".join(rng.choice(alphabet) for _ in range(rng.randint(1, 12)))
        once = normalize_text(sample)
        assert normalize_text(once) == once, repr(sample)
