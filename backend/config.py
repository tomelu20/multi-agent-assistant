import os
from typing import List, Optional
from pydantic_settings import BaseSettings, SettingsConfigDict
from functools import lru_cache

class Settings(BaseSettings):
    DATABASE_URL: str

    SECRET_KEY: str
    ALGORITHM: str
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480

    CORS_ORIGINS: str
    GOOGLE_CLIENT_ID: str
    GOOGLE_CLIENT_SECRET: Optional[str] = None  # necesar pentru sincronizarea cu Google Calendar
    GOOGLE_CALENDAR_TIMEZONE: str = "Europe/Bucharest"

    # Claude (Anthropic). Dacă lipsește cheia, SDK-ul folosește profilul `ant auth login`.
    ANTHROPIC_API_KEY: Optional[str] = None
    CLAUDE_MODEL: str = "claude-opus-5-5"
    CALENDAR_AGENT_EFFORT: str = "medium"  # low | medium | high | xhigh | max

    # Titlurile chat-urilor sunt generate cu Gemini (cheie gratuită de pe aistudio.google.com).
    GEMINI_API_KEY: Optional[str] = None
    GEMINI_TITLE_MODEL: str = "gemini-3.1-flash-lite"

    # Memoria pe termen scurt expiră automat după acest număr de zile (dacă nu se alege altă durată).
    SHORT_TERM_MEMORY_DAYS: int = 7

    model_config = SettingsConfigDict(
        env_file = ".env",
        env_file_encoding = "utf-8",
        extra = "ignore"
    )

@lru_cache()
def get_settings():
    return Settings()

settings = get_settings()