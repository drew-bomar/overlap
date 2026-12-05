from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file="../.env", extra="ignore")

    database_url: str
    cookie_secure: bool = False
    # hook + installer served to developers; the Docker image copies it in
    agent_kit_dir: Path = Path(__file__).resolve().parents[2] / "agent-kit"
    # Stage 2 analyst: "mock" writes explanations locally; "live" calls Claude
    analyst_mode: Literal["mock", "live"] = "mock"
    analyst_model: str = "claude-opus-5-5"
    analyst_daily_cap: int = (
        300  # live calls per day, app-wide; past it, mock takes over
    )
    anthropic_api_key: str | None = None


settings = Settings()
