from ai_engine.text.split import split_requirements


def items(text: str, **kwargs) -> list[tuple[str | None, str]]:
    _, result = split_requirements(text, **kwargs)
    return [(item.heading, item.content) for item in result]


def test_numbered_sections_with_sub_items() -> None:
    text = """System requirements
1. Login
1.1 The user logs in with email and password.
1.2 The account locks after 5 failed attempts.
1.3 Passwords have 8-64 characters
2. Orders
- A user orders at most 10 items
- Shipping costs at least 50 THB
3. Payment
Card payments are confirmed by email within 1 minute.
"""
    assert items(text) == [
        ("1. Login", "1.1 The user logs in with email and password."),
        ("1. Login", "1.2 The account locks after 5 failed attempts."),
        ("1. Login", "1.3 Passwords have 8-64 characters"),
        ("2. Orders", "A user orders at most 10 items"),
        ("2. Orders", "Shipping costs at least 50 THB"),
        ("3. Payment", "Card payments are confirmed by email within 1 minute."),
    ]


def test_flat_numbered_list_is_items_not_headings() -> None:
    assert items("1. First thing\n2. Second thing\n3. Third thing") == [
        (None, "1. First thing"),
        (None, "2. Second thing"),
        (None, "3. Third thing"),
    ]


def test_markdown_headings_and_bullets() -> None:
    text = "# Search\n\n* by name\n* by code\n\n## Results\n• 20 per page"
    assert items(text) == [
        ("Search", "by name"),
        ("Search", "by code"),
        ("Results", "20 per page"),
    ]


def test_requirement_ids_are_items() -> None:
    text = "Login\nFR-01 Users log in\nFR-02: Lock after 5 tries\nNFR 3 Response under 2 s"
    assert items(text) == [
        ("Login", "FR-01 Users log in"),
        ("Login", "FR-02: Lock after 5 tries"),
        ("Login", "NFR 3 Response under 2 s"),
    ]


def test_thai_letter_and_parenthesised_enumerations() -> None:
    text = "ข้อกำหนด\nก. ผู้ใช้ค้นหาสินค้าได้\nข. ระบบแสดงผล 20 รายการ\n(1) ไม่ต่ำกว่า 2 ตัวอักษร"
    assert [content for _, content in items(text)] == [
        "ก. ผู้ใช้ค้นหาสินค้าได้",
        "ข. ระบบแสดงผล 20 รายการ",
        "(1) ไม่ต่ำกว่า 2 ตัวอักษร",
    ]


def test_indented_lines_continue_the_previous_item() -> None:
    text = "- ผู้ใช้ต้องกรอกรหัสผ่าน\n  อย่างน้อย 8 ตัวอักษร\n- second"
    assert items(text) == [
        (None, "ผู้ใช้ต้องกรอกรหัสผ่าน อย่างน้อย 8 ตัวอักษร"),
        (None, "second"),
    ]


def test_plain_paragraphs_become_one_item_each() -> None:
    text = "The system sends a receipt.\nIt has the order number.\n\nRefunds take 7 days."
    assert [content for _, content in items(text)] == [
        "The system sends a receipt.",
        "It has the order number.",
        "Refunds take 7 days.",
    ]


def test_long_lines_are_never_headings() -> None:
    long_line = "x" * 90
    assert items(f"{long_line}\n- a") == [(None, long_line), (None, "a")]


def test_source_page_from_page_starts() -> None:
    text = "- page one item\n\n- page two item"
    second_page = text.index("- page two")
    _, result = split_requirements(text, page_starts=[0, second_page])
    assert [item.source_page for item in result] == [1, 2]


def test_returns_normalized_text() -> None:
    normalized, result = split_requirements("- \u0e19\u0e4d\u0e49\u0e32\r\n")
    assert normalized == "- น้ำ"
    assert result[0].content == "น้ำ"
