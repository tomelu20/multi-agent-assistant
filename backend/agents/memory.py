"""Memoria utilizatorului (tabela `user_memories`) folosită de agenți.

* long_term  – preferințe persistente; nu expiră (expires_at = NULL).
* short_term – context temporar (ex. „focusul principal e licența”); expiră automat
  la `expires_at`. Intrările expirate nu mai sunt returnate și nici trimise agenților.

Orele sunt ora locală a serverului, la fel ca SYSDATETIME() din SQL Server.
"""
from datetime import datetime, timedelta
from typing import List, Optional
from uuid import UUID

from sqlalchemy import or_
from sqlalchemy.orm import Query, Session

from config import settings
from models import UserMemory

# Setări de sistem salvate tot în user_memories; nu sunt preferințe pentru agent.
SETTING_USE_MEMORY = "use_memory_in_planner"
SETTING_REQUIRE_APPROVAL = "require_write_approval"
SYSTEM_SETTING_KEYS = {SETTING_USE_MEMORY, SETTING_REQUIRE_APPROVAL}

MAX_MEMORIES_IN_PROMPT = 30
MAX_VALUE_CHARS = 500


def now() -> datetime:
    return datetime.now()


def short_term_expiry(days: Optional[int] = None) -> datetime:
    return now() + timedelta(days=days or settings.SHORT_TERM_MEMORY_DAYS)


def active_memories_query(db: Session, user_id: UUID) -> Query:
    """Intrările nesterse și neexpirate ale utilizatorului."""
    return db.query(UserMemory).filter(
        UserMemory.user_id == user_id,
        UserMemory.is_deleted == False,  # noqa: E712
        or_(UserMemory.expires_at.is_(None), UserMemory.expires_at > now()),
    )


def build_memory_context(db: Session, user_id: UUID) -> Optional[str]:
    """Textul cu memoria utilizatorului pentru prompt-ul agentului.

    Returnează None dacă utilizatorul a dezactivat „Reutilizare Context în Planner”
    sau dacă nu are nicio intrare activă.
    """
    memories: List[UserMemory] = (
        active_memories_query(db, user_id).order_by(UserMemory.updated_at.desc()).all()
    )

    use_memory = next((m for m in memories if m.key == SETTING_USE_MEMORY), None)
    if use_memory is not None and use_memory.value.strip().lower() == "false":
        return None

    prefs = [m for m in memories if m.key not in SYSTEM_SETTING_KEYS][:MAX_MEMORIES_IN_PROMPT]
    if not prefs:
        return None

    long_term = [m for m in prefs if m.memory_type == "long_term"]
    short_term = [m for m in prefs if m.memory_type == "short_term"]

    def line(m: UserMemory) -> str:
        value = m.value.strip()[:MAX_VALUE_CHARS]
        suffix = f" (valabil până la {m.expires_at.strftime('%d-%m-%Y')})" if m.expires_at else ""
        return f"- {m.key}: {value}{suffix}"

    parts = ["[Memorie utilizator]"]
    if long_term:
        parts.append("Preferințe pe termen lung:")
        parts.extend(line(m) for m in long_term)
    if short_term:
        parts.append("Context pe termen scurt (temporar):")
        parts.extend(line(m) for m in short_term)
    return "\n".join(parts)
