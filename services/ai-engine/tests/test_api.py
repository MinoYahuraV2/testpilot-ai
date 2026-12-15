from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from ai_engine.config import Settings, get_settings
from ai_engine.main import app

DOCS = Path(__file__).parent / "fixtures" / "documents"


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def test_split_endpoint(client: TestClient) -> None:
    response = client.post(
        "/split", json={"text": "ข้อกำหนด\n- ผู้ใช้ค้นหาได้\n- \u0e19\u0e4d\u0e49\u0e32"}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["text"] == "ข้อกำหนด\n- ผู้ใช้ค้นหาได้\n- น้ำ"
    assert body["items"] == [
        {"content": "ผู้ใช้ค้นหาได้", "heading": "ข้อกำหนด", "source_page": None},
        {"content": "น้ำ", "heading": "ข้อกำหนด", "source_page": None},
    ]


def test_split_rejects_whitespace_only_text(client: TestClient) -> None:
    response = client.post("/split", json={"text": " \n\u200b\n "})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "NO_EXTRACTABLE_TEXT"


def test_extract_pdf_endpoint(client: TestClient) -> None:
    data = (DOCS / "thai_word_sarabun.pdf").read_bytes()
    response = client.post(
        "/extract?type=pdf&max_pages=50",
        content=data,
        headers={"content-type": "application/octet-stream"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["page_count"] == 2
    assert len(body["items"]) == 9
    assert body["items"][-1]["source_page"] == 2


def test_extract_error_envelope(client: TestClient) -> None:
    response = client.post("/extract?type=pdf", content=b"MZ not a pdf")
    assert response.status_code == 415
    assert response.json() == {
        "error": {
            "code": "UNSUPPORTED_FILE_TYPE",
            "message": "The file content is not a valid PDF file",
            "details": {"declared": "pdf", "detected": "txt"},
        }
    }


def test_extract_respects_max_pages_parameter(client: TestClient) -> None:
    data = (DOCS / "thai_word_sarabun.pdf").read_bytes()
    response = client.post("/extract?type=pdf&max_pages=1", content=data)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "TOO_MANY_PAGES"


def test_extract_body_size_cap(client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(extract_max_bytes=10)
    response = client.post("/extract?type=txt", content=b"x" * 11)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "FILE_TOO_LARGE"


def test_extract_rejects_unknown_type(client: TestClient) -> None:
    response = client.post("/extract?type=exe", content=b"x")
    assert response.status_code == 422


def test_normalize_endpoint(client: TestClient) -> None:
    response = client.post("/normalize", json={"texts": ["\u0e19\u0e4d\u0e49\u0e32  x\r\n", ""]})
    assert response.status_code == 200
    assert response.json() == {"texts": ["\u0e19\u0e49\u0e33 x", ""]}


def test_normalize_accepts_the_largest_batch_the_api_sends(client: TestClient) -> None:
    """S7-03: 1 content + 2 texts per item for 1,000 items = 2,001 texts."""
    from ai_engine.main import NORMALIZE_MAX_TEXTS

    assert NORMALIZE_MAX_TEXTS == 2001
    ok = client.post("/normalize", json={"texts": ["x"] * 2001})
    assert ok.status_code == 200
    assert len(ok.json()["texts"]) == 2001
    assert client.post("/normalize", json={"texts": ["x"] * 2002}).status_code == 422
