from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_env: str = "development"
    app_secret_key: str = "development-only-change-me"
    database_url: str = "mongodb://localhost:27017"
    database_name: str = "driveguard"
    cors_origins: str = "http://localhost:5173"
    mongo_server_selection_timeout_ms: int = 1000
    vision_ear_closed_threshold: float = Field(default=0.20, gt=0, lt=1)
    vision_prolonged_closure_seconds: float = Field(default=2.0, gt=0, le=10)
    vision_head_tilt_threshold_degrees: float = Field(default=25.0, gt=0, le=90)
    vision_sustained_tilt_seconds: float = Field(default=2.0, gt=0, le=10)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
