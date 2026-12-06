from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./property_manager.db"
    jwt_secret_key: str = "local-development-only-change-me"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    document_storage_backend: Literal["local", "r2"] = "local"
    document_storage_dir: str = "./uploads"
    document_max_file_size_bytes: int = Field(default=10 * 1024 * 1024, gt=0)
    document_max_files_per_upload: int = Field(default=10, gt=0)
    document_retention_years: int = Field(default=1, ge=1)
    document_cancelled_retention_days: int = Field(default=30, ge=0)
    document_retention_grace_days: int = Field(default=30, ge=1)
    document_retention_job_interval_hours: int = Field(default=24, ge=1)
    document_backup_retention_days: int = Field(default=90, ge=1)
    r2_account_id: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket_name: str | None = None
    r2_endpoint_url: str | None = None

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
