import sys
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parents[3]


@dataclass(frozen=True)
class Settings:
    bot_token: str
    database_url: str
    auth_token: str | None


def load_settings() -> Settings:
    load_dotenv(ROOT_DIR / ".env")

    import os

    bot_token = os.environ.get("BOT_TOKEN")
    if not bot_token:
        sys.exit("eroare: variabila de mediu BOT_TOKEN lipsește (vezi .env.example)")

    return Settings(
        bot_token=bot_token,
        database_url=os.environ.get("DATABASE_URL", "data/atbot.db"),
        auth_token=os.environ.get("TURSO_AUTH_TOKEN"),
    )
