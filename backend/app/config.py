from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file="../.env", extra="ignore")

    database_url: str
    cookie_secure: bool = False
    # hook + installer served to developers; the Docker image copies it in
    agent_kit_dir: Path = Path(__file__).resolve().parents[2] / "agent-kit"


settings = Settings()
