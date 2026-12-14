from datetime import datetime
from typing import List, Optional
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from agents.memory import SYSTEM_SETTING_KEYS, active_memories_query, short_term_expiry
from config import settings
from database import get_db
from models import User, UserMemory
from schemas.schemas import UserMemoryCreate, UserMemoryResponse

router = APIRouter(prefix="/api/memories", tags=["User Memories"])
bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
        credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
        db: Session = Depends(get_db),
) -> User:
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autentificarea este necesară pentru gestionarea memoriei.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        payload = jwt.decode(
            credentials.credentials,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
        )
        user_id = UUID(payload["sub"])
    except (JWTError, KeyError, TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token de autentificare invalid sau expirat.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Utilizatorul autentificat nu mai există.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


@router.get("/", response_model=List[UserMemoryResponse])
def get_user_memories(
        memory_type: Optional[str] = Query(default=None, description="Filtrare: 'long_term' sau 'short_term'"),
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    # Intrările pe termen scurt expirate nu mai sunt returnate.
    query = active_memories_query(db, current_user.id)

    if memory_type in ("long_term", "short_term"):
        query = query.filter(UserMemory.memory_type == memory_type)

    return query.order_by(UserMemory.updated_at.desc()).all()


@router.post("/", response_model=UserMemoryResponse, status_code=status.HTTP_201_CREATED)
def create_or_upsert_memory(
        payload: UserMemoryCreate,
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    if payload.memory_type not in ("long_term", "short_term"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="memory_type trebuie să fie 'long_term' sau 'short_term'.",
        )

    normalized_key = payload.key.strip().lower().replace(" ", "_")
    if not normalized_key or not payload.value.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cheia și valoarea nu pot fi goale.",
        )

    if payload.memory_type == "short_term" and normalized_key in SYSTEM_SETTING_KEYS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Setările de sistem se salvează doar în memoria pe termen lung.",
        )

    # Memoria pe termen lung nu expiră; cea pe termen scurt primește o dată de expirare
    # (reînnoită la fiecare actualizare a aceleiași chei).
    expires_at = short_term_expiry(payload.expires_in_days) if payload.memory_type == "short_term" else None

    existing_memory = (
        db.query(UserMemory)
        .filter(
            UserMemory.user_id == current_user.id,
            UserMemory.memory_type == payload.memory_type,
            UserMemory.key == normalized_key,
            UserMemory.is_deleted == False,
            )
        .first()
    )

    if existing_memory:
        existing_memory.value = payload.value.strip()
        existing_memory.expires_at = expires_at
        existing_memory.updated_at = datetime.utcnow()
        db.commit()
        db.refresh(existing_memory)
        return existing_memory

    new_memory = UserMemory(
        user_id=current_user.id,
        memory_type=payload.memory_type,
        key=normalized_key,
        value=payload.value.strip(),
        is_deleted=False,
        expires_at=expires_at,
    )
    db.add(new_memory)
    db.commit()
    db.refresh(new_memory)
    return new_memory


@router.delete("/short-term", status_code=status.HTTP_200_OK)
def clear_short_term_memories(
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    updated_count = (
        db.query(UserMemory)
        .filter(
            UserMemory.user_id == current_user.id,
            UserMemory.memory_type == "short_term",
            UserMemory.is_deleted == False,
            )
        .update({"is_deleted": True, "updated_at": datetime.utcnow()}, synchronize_session=False)
    )
    db.commit()

    return {"message": "Memoria pe termen scurt a fost resetată.", "deleted_count": updated_count}


@router.delete("/{memory_id}", status_code=status.HTTP_200_OK)
def delete_memory(
        memory_id: UUID,
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    memory = (
        db.query(UserMemory)
        .filter(
            UserMemory.id == memory_id,
            UserMemory.user_id == current_user.id,
            UserMemory.is_deleted == False,
            )
        .first()
    )

    if not memory:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Intrarea din memorie nu a fost găsită.",
        )

    memory.is_deleted = True
    memory.updated_at = datetime.utcnow()
    db.commit()

    return {"message": "Intrarea a fost ștearsă.", "id": str(memory_id)}