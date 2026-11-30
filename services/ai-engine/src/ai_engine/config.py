"""Runtime settings, read from environment variables.

The LLM API key is held only by this service (and never logged or returned).
"""

from functools import lru_cache

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=None, extra="ignore")

    llm_provider: str = "openai"
    llm_api_key: SecretStr | None = None
    llm_model: str | None = None

    @property
    def llm_configured(self) -> bool:
        key = self.llm_api_key.get_secret_value() if self.llm_api_key else ""
        return bool(key and self.llm_model)


@lru_cache
def get_settings() -> Settings:
    return Settings()
