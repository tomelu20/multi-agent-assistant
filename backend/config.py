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
    # Get My Project Done (Maestro): planificarea unui proiect întreg cere mai mult raționament.
    PROJECT_AGENT_EFFORT: str = "high"

    # Asistentul de email (Hermes). Modelul implicit e CLAUDE_MODEL; triajul e o sarcină simplă -> efort mic.
    EMAIL_AGENT_MODEL: Optional[str] = None
    EMAIL_AGENT_EFFORT: str = "low"
    # Se sincronizează doar emailurile primite după conectare (+ câteva zile în urmă, ca inboxul să nu fie gol).
    EMAIL_INITIAL_BACKFILL_DAYS: int = 3
    # Doar tab-ul Primary din inbox (Spam / Trash nu sunt returnate niciodată de API).
    EMAIL_SYNC_QUERY: str = "in:inbox category:primary"
    EMAIL_SYNC_MAX_MESSAGES: int = 200         # plafon de siguranță pentru mesaje noi aduse la o sincronizare
    EMAIL_ANALYZE_PER_SYNC: int = 20           # câte emailuri se analizează cu AI la o sincronizare
    EMAIL_ANALYZE_CONCURRENCY: int = 4         # analize Claude în paralel
    EMAIL_AUTO_SYNC_MINUTES: int = 2           # sincronizare automată în fundal (0 = dezactivată)
    EMAIL_MAX_ATTACHMENTS_MB: int = 20         # limita totală a atașamentelor unui răspuns (Gmail acceptă 25 MB)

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