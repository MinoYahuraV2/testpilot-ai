from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from ai_engine.config import Settings, get_settings
from ai_engine.main import app


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def test_health_reports_ok_without_llm_settings(client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(llm_api_key=None, llm_model=None)
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["llm_configured"] is False
    assert isinstance(body["pdftotext_available"], bool)


def test_health_never_exposes_the_api_key(client: TestClient) -> None:
    secret = "sk-test-should-never-leak"  # noqa: S105 - test fixture, not a real key
    app.dependency_overrides[get_settings] = lambda: Settings(
        llm_provider="openai", llm_api_key=secret, llm_model="test-model"
    )
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["llm_configured"] is True
    assert secret not in response.text


def test_settings_read_from_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("LLM_MODEL", "some-model")
    monkeypatch.setenv("LLM_API_KEY", "env-secret-value")
    settings = Settings()
    assert settings.llm_provider == "anthropic"
    assert settings.llm_configured is True
    assert "env-secret-value" not in repr(settings)
