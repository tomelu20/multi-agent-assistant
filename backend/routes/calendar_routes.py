from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session
from typing import List
from uuid import UUID

from pydantic import BaseModel

from database import get_db
from config import settings
from models import CalendarEvent, User, Workflow
from schemas.schemas import CalendarEventCreate, CalendarEventResponse
from services import google_calendar

router = APIRouter(prefix="/calendar", tags=["Calendar"])
bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autentificarea este necesară pentru calendar.",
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


@router.get("/events", response_model=List[CalendarEventResponse])
def get_calendar_events(
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    events = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.user_id == current_user.id)
        .order_by(CalendarEvent.event_date, CalendarEvent.event_time) # <- Modificat aici
        .all()
    )
    return events


@router.post("/events", response_model=CalendarEventResponse, status_code=status.HTTP_201_CREATED)
def create_calendar_event(
    event_data: CalendarEventCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if event_data.workflow_id is not None:
        workflow = (
            db.query(Workflow)
            .filter(
                Workflow.id == event_data.workflow_id,
                Workflow.user_id == current_user.id,
            )
            .first()
        )
        if workflow is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Workflow-ul nu a fost găsit.",
            )

    new_event = CalendarEvent(
        title=event_data.title,
        event_date=event_data.date,
        event_time=event_data.time,
        event_end_time=event_data.end_time,
        user_id=current_user.id,
        workflow_id=event_data.workflow_id,
    )

    db.add(new_event)
    db.commit()

    # Evenimentul e salvat local; îl trimitem și în Google Calendar (dacă e conectat).
    if google_calendar.push_event(db, new_event) == google_calendar.SYNCED:
        db.commit()
    db.refresh(new_event)

    return new_event


@router.delete("/events/{event_id}", status_code=status.HTTP_200_OK)
def delete_calendar_event(
    event_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    event = (
        db.query(CalendarEvent)
        .filter(
            CalendarEvent.id == event_id,
            CalendarEvent.user_id == current_user.id,
        )
        .first()
    )

    if not event:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Evenimentul nu a fost găsit în calendar.",
        )

    google_calendar.delete_event(db, event)
    db.delete(event)
    db.commit()

    return {"message": "Evenimentul a fost șters cu succes din calendar."}


# ---------- Google Calendar ----------

class GoogleConnectRequest(BaseModel):
    code: str


def _google_status(db: Session, user_id: UUID) -> dict:
    credential = google_calendar.get_credential(db, user_id)
    return {
        "configured": google_calendar.is_configured(),
        "connected": credential is not None,
        "google_email": credential.google_email if credential else None,
    }


@router.get("/google/status")
def google_calendar_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _google_status(db, current_user.id)


@router.post("/google/connect")
def connect_google_calendar(
    payload: GoogleConnectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Conectează Google Calendar și trimite acolo evenimentele existente care nu sunt încă sincronizate."""
    try:
        google_calendar.connect(db, current_user.id, payload.code)
        result = google_calendar.sync_user_events(db, current_user.id)
    except google_calendar.GoogleCalendarError as err:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(err))
    return {**_google_status(db, current_user.id), **result}


@router.post("/google/sync")
def sync_google_calendar(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Retrimite în Google evenimentele care nu au ajuns acolo (ex. Google a fost indisponibil)."""
    try:
        result = google_calendar.sync_user_events(db, current_user.id)
    except google_calendar.GoogleCalendarError as err:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(err))
    return {**_google_status(db, current_user.id), **result}


@router.delete("/google/connect")
def disconnect_google_calendar(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    google_calendar.disconnect(db, current_user.id)
    return _google_status(db, current_user.id)