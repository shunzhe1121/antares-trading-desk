"""Deployment settings, read from environment variables (see env.example; every one has a working default).

Only what the person deploying decides once goes here. Anything a user sets up lives on the settings page
(user_settings, app/connections.py); tests/test_config.py makes a new field here a deliberate choice."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="ANTARES_", extra="ignore")

    data_dir: Path = Path("data")
    database_url: str = ""  # defaults to sqlite file inside data_dir
    # Folder where the Claude bridge task drops investment-ledger JSON snapshots.
    inbox_dir: Path = Path("data/inbox")

    # Market data: "akshare" (free, needs internet), "offline" (only cached bars in DB) or "demo" (an invented
    # market and trader for a first look; fills an empty database, see market/demo.py).
    market_provider: str = "akshare"
    benchmark_code: str = "510300"  # CSI 300 ETF the P&L is compared against
    quote_interval_seconds: int = 60

    # Key that seals secrets saved on the settings page. Empty = generated into data/secret.key on first use.
    secret_key: str = ""

    # Older versions took the signal key, the push robots and the review model from here. They now live on
    # the settings page; values found here are moved there once at startup (connections.adopt_env) and not
    # read again.
    signal_api_key: str = ""
    wecom_webhook: str = ""
    feishu_webhook: str = ""
    llm_provider: str = ""
    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""

    default_user: str = "me"

    @property
    def db_url(self) -> str:
        if self.database_url:
            return self.database_url
        self.data_dir.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{(self.data_dir / 'antares.db').as_posix()}"


@lru_cache
def get_settings() -> Settings:
    return Settings()
