"""Sincronizare aplicație -> Google Calendar (într-o singură direcție).

Fluxul:
  1. Frontend-ul obține un *authorization code* prin Google Identity Services
     (scope `calendar.events`) și îl trimite la `POST /calendar/google/connect`.
  2. Backend-ul schimbă codul pe un refresh token (`connect`) și îl salvează în
     `google_calendar_credentials`.
  3. Orice eveniment care ajunge în calendarul aplicației (adăugat manual sau aprobat
     după propunerea agentului) e trimis și în Google Calendar (`push_event`), iar
     ștergerea lui din aplicație îl șterge și din Google (`delete_event`).

Eșecurile Google NU blochează calendarul local: evenimentul rămâne salvat în aplicație,
doar fără `google_event_id`, și poate fi trimis ulterior cu `sync_user_events`.
"""
import logging
from datetime import datetime, timedelta
from typing import Any, Dict, Optional
from uuid import UUID

import requests
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from sqlalchemy.orm import Session

from config import settings
from models import CalendarEvent, GoogleCalendarCredential

logger = logging.getLogger(__name__)

CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events"
TOKEN_URI = "https://oauth2.googleapis.com/token"
REVOKE_URI = "https://oauth2.googleapis.com/revoke"
USERINFO_URI = "https://www.googleapis.com/oauth2/v3/userinfo"

DATE_FMT = "%d-%m-%Y"
TIME_FMT = "%H:%M"
ALL_DAY = "All Day"
DEFAULT_EVENT_DURATION_MIN = 60

# Rezultatele posibile ale unei sincronizări de eveniment.
SYNCED = "synced"
NOT_CONNECTED = "not_connected"
FAILED = "failed"


class GoogleCalendarError(Exception):
    """Eroare afișabilă utilizatorului (mesaj în română)."""


def is_configured() -> bool:
    return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)


def get_credential(db: Session, user_id: UUID) -> Optional[GoogleCalendarCredential]:
    return db.query(GoogleCalendarCredential).filter(GoogleCalendarCredential.user_id == user_id).first()


# ---------- conectare / deconectare ----------

def connect(db: Session, user_id: UUID, code: str) -> GoogleCalendarCredential:
    """Schimbă authorization code-ul primit din popup-ul Google pe un refresh token și îl salvează."""
    if not is_configured():
        raise GoogleCalendarError("Sincronizarea Google nu este configurată pe server (lipsește GOOGLE_CLIENT_SECRET).")

    try:
        resp = requests.post(TOKEN_URI, data={
            "code": code,
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            # Codurile obținute cu GIS în modul popup folosesc redirect_uri special "postmessage".
            "redirect_uri": "postmessage",
            "grant_type": "authorization_code",
        }, timeout=15)
    except requests.RequestException as err:
        raise GoogleCalendarError("Nu s-a putut contacta Google. Încearcă din nou.") from err

    tokens = resp.json() if resp.content else {}
    if resp.status_code != 200:
        logger.warning("Schimbul codului Google a eșuat: %s", tokens)
        raise GoogleCalendarError("Google a refuzat autorizarea. Încearcă să te conectezi din nou.")

    if CALENDAR_SCOPE not in (tokens.get("scope") or "").split():
        raise GoogleCalendarError("Nu ai acordat permisiunea de acces la Google Calendar.")

    credential = get_credential(db, user_id)
    refresh_token = tokens.get("refresh_token")
    if not refresh_token and not credential:
        raise GoogleCalendarError(
            "Google nu a trimis un refresh token. Elimină accesul aplicației din contul Google "
            "(myaccount.google.com/permissions) și conectează-te din nou."
        )

    google_email = None
    try:
        info = requests.get(USERINFO_URI, headers={"Authorization": f"Bearer {tokens['access_token']}"}, timeout=10)
        if info.status_code == 200:
            google_email = info.json().get("email")
    except requests.RequestException:
        pass

    if credential is None:
        credential = GoogleCalendarCredential(user_id=user_id, refresh_token=refresh_token, calendar_id="primary")
        db.add(credential)
    elif refresh_token:
        credential.refresh_token = refresh_token
    if google_email:
        credential.google_email = google_email

    db.commit()
    db.refresh(credential)
    return credential


def disconnect(db: Session, user_id: UUID) -> None:
    credential = get_credential(db, user_id)
    if credential is None:
        return
    try:
        requests.post(REVOKE_URI, params={"token": credential.refresh_token}, timeout=10)
    except requests.RequestException:
        logger.warning("Revocarea token-ului Google a eșuat pentru utilizatorul %s", user_id)
    db.delete(credential)
    db.commit()


# ---------- API Google Calendar ----------

def _service(credential: GoogleCalendarCredential):
    creds = Credentials(
        token=None,
        refresh_token=credential.refresh_token,
        token_uri=TOKEN_URI,
        client_id=settings.GOOGLE_CLIENT_ID,
        client_secret=settings.GOOGLE_CLIENT_SECRET,
        scopes=[CALENDAR_SCOPE],
    )
    try:
        creds.refresh(Request())
    except GoogleAuthError as err:
        raise GoogleCalendarError("Accesul la Google Calendar a expirat sau a fost revocat. Reconectează contul.") from err
    return build("calendar", "v3", credentials=creds, cache_discovery=False)


def _event_body(event: CalendarEvent) -> Dict[str, Any]:
    day = datetime.strptime(event.event_date, DATE_FMT)
    body: Dict[str, Any] = {
        "summary": event.title,
        "description": "Adăugat din Productivity Assistant.",
        "extendedProperties": {"private": {"productivity_assistant_event_id": str(event.id)}},
    }
    if event.event_time == ALL_DAY:
        body["start"] = {"date": day.strftime("%Y-%m-%d")}
        body["end"] = {"date": (day + timedelta(days=1)).strftime("%Y-%m-%d")}
        return body

    start_t = datetime.strptime(event.event_time, TIME_FMT)
    start = day.replace(hour=start_t.hour, minute=start_t.minute)
    if event.event_end_time:
        end_t = datetime.strptime(event.event_end_time, TIME_FMT)
        end = day.replace(hour=end_t.hour, minute=end_t.minute)
    else:
        end = start + timedelta(minutes=DEFAULT_EVENT_DURATION_MIN)
    if end <= start:
        end = start + timedelta(minutes=DEFAULT_EVENT_DURATION_MIN)

    tz = settings.GOOGLE_CALENDAR_TIMEZONE
    body["start"] = {"dateTime": start.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": tz}
    body["end"] = {"dateTime": end.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": tz}
    return body


def push_event(db: Session, event: CalendarEvent, service=None) -> str:
    """Trimite evenimentul în Google Calendar și salvează `google_event_id` (fără commit).
    Returnează SYNCED / NOT_CONNECTED / FAILED; nu aruncă excepții."""
    if event.google_event_id:
        return SYNCED
    credential = get_credential(db, event.user_id)
    if credential is None or not is_configured():
        return NOT_CONNECTED
    try:
        service = service or _service(credential)
        created = service.events().insert(calendarId=credential.calendar_id, body=_event_body(event)).execute()
        event.google_event_id = created["id"]
        return SYNCED
    except (GoogleCalendarError, HttpError, GoogleAuthError, ValueError, KeyError) as err:
        logger.warning("Evenimentul %s nu a putut fi trimis în Google Calendar: %s", event.id, err)
        return FAILED


def delete_event(db: Session, event: CalendarEvent) -> None:
    """Șterge evenimentul corespondent din Google Calendar (best effort)."""
    if not event.google_event_id:
        return
    credential = get_credential(db, event.user_id)
    if credential is None or not is_configured():
        return
    try:
        _service(credential).events().delete(calendarId=credential.calendar_id, eventId=event.google_event_id).execute()
    except HttpError as err:
        # 404/410 = evenimentul a fost deja șters direct din Google Calendar.
        if getattr(err.resp, "status", None) not in (404, 410):
            logger.warning("Evenimentul %s nu a putut fi șters din Google Calendar: %s", event.id, err)
    except (GoogleCalendarError, GoogleAuthError) as err:
        logger.warning("Evenimentul %s nu a putut fi șters din Google Calendar: %s", event.id, err)


def sync_user_events(db: Session, user_id: UUID) -> Dict[str, int]:
    """Trimite în Google toate evenimentele utilizatorului care nu au fost încă sincronizate."""
    credential = get_credential(db, user_id)
    if credential is None:
        raise GoogleCalendarError("Google Calendar nu este conectat.")

    pending = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.user_id == user_id, CalendarEvent.google_event_id.is_(None))
        .all()
    )
    if not pending:
        return {"synced": 0, "failed": 0}

    service = _service(credential)
    synced = failed = 0
    for event in pending:
        if push_event(db, event, service=service) == SYNCED:
            synced += 1
        else:
            failed += 1
    db.commit()
    return {"synced": synced, "failed": failed}
