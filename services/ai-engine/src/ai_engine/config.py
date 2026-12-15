"""Runtime settings, read from environment variables.

The LLM API key is held only by this service (and never logged or returned).
"""

import shutil
from functools import lru_cache

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=None, extra="ignore")

    llm_provider: str = "openai"
    llm_api_key: SecretStr | None = None
    llm_model: str | None = None

    #: Poppler pdftotext binary (name on PATH or full path).
    pdftotext_path: str = "pdftotext"
    extract_timeout_seconds: int = 30
    #: Cap on pdftotext output (plain text; 4x for the bbox layout). 200k Thai chars ~ 600 kB.
    pdftotext_max_output_bytes: int = 8 * 1024 * 1024
    #: Request body cap for /extract (the API enforces the real 10 MB limit first).
    extract_max_bytes: int = 11 * 1024 * 1024
    docx_max_uncompressed_bytes: int = 100 * 1024 * 1024
    docx_max_entries: int = 5000
    #: Cap for /split input, in characters (the API enforces the real limits).
    split_max_chars: int = 1_000_000
    #: Cap for the sum of /normalize texts. Above the API's 5 MB JSON body limit, so any
    #: request the API accepts is processed; the API enforces the real character limits.
    normalize_max_chars: int = 6_000_000

    @property
    def llm_configured(self) -> bool:
        key = self.llm_api_key.get_secret_value() if self.llm_api_key else ""
        return bool(key and self.llm_model)

    @property
    def pdftotext_available(self) -> bool:
        return shutil.which(self.pdftotext_path) is not None


@lru_cache
def get_settings() -> Settings:
    return Settings()
