"""Stratul de unelte (tool layer) pentru Calendar Agent.

Singura unealtă de "scriere" (propose_event) NU creează evenimentul: creează o
cerere de aprobare (UserApproval). Evenimentul se scrie abia în
`execute_calendar_approval`, după ce utilizatorul apasă "Aprobă".
"""
import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy.orm import Session

from models import CalendarEvent, UserApproval
from schemas.schemas import CalendarEventCreate

DATE_FMT = "%d-%m-%Y"
TIME_FMT = "%H:%M"
ALL_DAY = "All Day"
# Evenimentele vechi nu au oră de terminare; presupunem o durată implicită.
DEFAULT_EVENT_DURATION_MIN = 60
MAX_RANGE_DAYS = 31

ACTION_CREATE_EVENT = "calendar.create_event"


class ToolError(Exception):
    """Eroare de validare returnată modelului ca tool_result cu is_error=True."""


@dataclass
class TimedEvent:
    id: str
    title: str
    date: str
    start: Optional[str]  # None pentru evenimente "All Day"
    end: Optional[str]

    @property
    def all_day(self) -> bool:
        return self.start is None

    def as_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "date": self.date,
            "start_time": self.start or ALL_DAY,
            "end_time": self.end,
        }


# ---------- helpers ----------

def _parse_date(value: str, field: str = "date") -> datetime:
    try:
        return datetime.strptime(value, DATE_FMT)
    except (TypeError, ValueError):
        raise ToolError(f"'{field}' trebuie să fie o dată validă în formatul DD-MM-YYYY (primit: {value!r}).")


def _parse_time(value: str, field: str) -> datetime:
    try:
        parsed = datetime.strptime(value, TIME_FMT)
    except (TypeError, ValueError):
        raise ToolError(f"'{field}' trebuie să fie o oră validă în formatul HH:MM (primit: {value!r}).")
    if parsed.strftime(TIME_FMT) != value:
        raise ToolError(f"'{field}' trebuie să fie în formatul HH:MM cu două cifre (primit: {value!r}).")
    return parsed


def _minutes(value: str) -> int:
    t = datetime.strptime(value, TIME_FMT)
    return t.hour * 60 + t.minute


def _fmt_minutes(total: int) -> str:
    return f"{total // 60:02d}:{total % 60:02d}"


def _to_timed(event: CalendarEvent) -> TimedEvent:
    start = event.event_time if event.event_time and event.event_time != ALL_DAY else None
    end = event.event_end_time
    if start and not end:
        end = _fmt_minutes(min(_minutes(start) + DEFAULT_EVENT_DURATION_MIN, 24 * 60 - 1))
    return TimedEvent(id=str(event.id), title=event.title, date=event.event_date, start=start, end=end)


def _events_on(db: Session, user_id: UUID, date: str) -> List[TimedEvent]:
    rows = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.user_id == user_id, CalendarEvent.event_date == date)
        .all()
    )
    events = [_to_timed(r) for r in rows]
    return sorted(events, key=lambda e: (not e.all_day, e.start or ""))


def _overlapping(events: List[TimedEvent], start: str, end: str) -> List[TimedEvent]:
    s, e = _minutes(start), _minutes(end)
    return [
        ev for ev in events
        if not ev.all_day and _minutes(ev.start) < e and s < _minutes(ev.end)
    ]


# ---------- read tools ----------

def list_events(db: Session, user_id: UUID, start_date: str, end_date: str) -> Dict[str, Any]:
    start = _parse_date(start_date, "start_date")
    end = _parse_date(end_date, "end_date")
    if end < start:
        raise ToolError("'end_date' trebuie să fie după sau egală cu 'start_date'.")
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise ToolError(f"Intervalul maxim este de {MAX_RANGE_DAYS} de zile.")

    # Datele sunt stocate ca text DD-MM-YYYY, deci filtrăm pe lista de zile din interval.
    days = [(start + timedelta(days=i)).strftime(DATE_FMT) for i in range((end - start).days + 1)]
    rows = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.user_id == user_id, CalendarEvent.event_date.in_(days))
        .all()
    )
    events = sorted(
        (_to_timed(r) for r in rows),
        key=lambda e: (_parse_date(e.date), not e.all_day, e.start or ""),
    )
    return {"start_date": start_date, "end_date": end_date, "count": len(events),
            "events": [e.as_dict() for e in events]}


def find_free_slots(db: Session, user_id: UUID, date: str, duration_minutes: int,
                    window_start: str, window_end: str) -> Dict[str, Any]:
    _parse_date(date)
    _parse_time(window_start, "window_start")
    _parse_time(window_end, "window_end")
    if _minutes(window_end) <= _minutes(window_start):
        raise ToolError("'window_end' trebuie să fie după 'window_start'.")
    if not isinstance(duration_minutes, int) or duration_minutes < 5 or duration_minutes > 24 * 60:
        raise ToolError("'duration_minutes' trebuie să fie un întreg între 5 și 1440.")

    events = _events_on(db, user_id, date)
    busy = sorted(
        (max(_minutes(e.start), _minutes(window_start)), min(_minutes(e.end), _minutes(window_end)))
        for e in events if not e.all_day
    )

    free: List[Dict[str, Any]] = []
    cursor = _minutes(window_start)
    for b_start, b_end in busy:
        if b_end <= cursor:
            continue
        if b_start - cursor >= duration_minutes:
            free.append({"start_time": _fmt_minutes(cursor), "end_time": _fmt_minutes(b_start),
                         "length_minutes": b_start - cursor})
        cursor = max(cursor, b_end)
    if _minutes(window_end) - cursor >= duration_minutes:
        free.append({"start_time": _fmt_minutes(cursor), "end_time": window_end,
                     "length_minutes": _minutes(window_end) - cursor})

    return {
        "date": date,
        "duration_minutes": duration_minutes,
        "window": f"{window_start}-{window_end}",
        "free_slots": free,
        "busy_events": [e.as_dict() for e in events if not e.all_day],
        "all_day_events": [e.as_dict() for e in events if e.all_day],
    }


def check_conflicts(db: Session, user_id: UUID, date: str, start_time: str, end_time: str) -> Dict[str, Any]:
    _parse_date(date)
    _parse_time(start_time, "start_time")
    _parse_time(end_time, "end_time")
    if _minutes(end_time) <= _minutes(start_time):
        raise ToolError("'end_time' trebuie să fie după 'start_time'.")
    conflicts = _overlapping(_events_on(db, user_id, date), start_time, end_time)
    return {"date": date, "start_time": start_time, "end_time": end_time,
            "has_conflict": bool(conflicts), "conflicts": [c.as_dict() for c in conflicts]}


# ---------- write tool (gated by human approval) ----------

def _validate_event_payload(title: str, date: str, start_time: str, end_time: str,
                            workflow_id: Optional[UUID]) -> CalendarEventCreate:
    try:
        return CalendarEventCreate(title=title, date=date, time=start_time,
                                   end_time=end_time, workflow_id=workflow_id)
    except ValidationError as err:
        msgs = "; ".join(e.get("msg", "") for e in err.errors())
        raise ToolError(f"Eveniment invalid: {msgs}")


def propose_event(db: Session, user_id: UUID, workflow_id: UUID, title: str, date: str,
                  start_time: str, end_time: str, reason: str) -> Dict[str, Any]:
    validated = _validate_event_payload(title, date, start_time, end_time, workflow_id)
    conflicts = _overlapping(_events_on(db, user_id, date), start_time, end_time)
    if conflicts:
        raise ToolError(
            "Intervalul se suprapune cu evenimente existente: "
            + json.dumps([c.as_dict() for c in conflicts], ensure_ascii=False)
            + ". Alege alt interval (folosește find_free_slots)."
        )

    # Evită propuneri duplicate în același workflow.
    payload = {"title": validated.title, "date": date, "start_time": start_time,
               "end_time": end_time, "reason": reason}
    pending = (
        db.query(UserApproval)
        .filter(UserApproval.workflow_id == workflow_id,
                UserApproval.action_type == ACTION_CREATE_EVENT,
                UserApproval.status == "pending_approval")
        .all()
    )
    for p in pending:
        existing = json.loads(p.action_payload)
        if all(existing.get(k) == payload[k] for k in ("title", "date", "start_time", "end_time")):
            return {"status": "pending_user_approval", "approval_id": str(p.id), "duplicate": True}

    approval = UserApproval(
        workflow_id=workflow_id,
        action_type=ACTION_CREATE_EVENT,
        action_payload=json.dumps(payload, ensure_ascii=False),
        status="pending_approval",
    )
    db.add(approval)
    db.flush()
    return {
        "status": "pending_user_approval",
        "approval_id": str(approval.id),
        "note": "Evenimentul NU a fost creat încă. Utilizatorul trebuie să aprobe propunerea în interfață.",
    }


def create_event_checked(db: Session, user_id: UUID, workflow_id: Optional[UUID], title: str, date: str,
                         start_time: str, end_time: str) -> Dict[str, Any]:
    """Creează un eveniment după validare și verificarea conflictelor (fără commit).
    Folosit după o confirmare explicită a utilizatorului (aprobare în chat sau acțiune din email)."""
    validated = _validate_event_payload(title, date, start_time, end_time, workflow_id)
    conflicts = _overlapping(_events_on(db, user_id, date), start_time, end_time)
    if conflicts:
        raise ToolError("Intervalul se suprapune cu: " + ", ".join(c.title for c in conflicts))

    event = CalendarEvent(
        user_id=user_id,
        workflow_id=workflow_id,
        title=validated.title,
        event_date=validated.date,
        event_time=validated.time,
        event_end_time=validated.end_time,
    )
    db.add(event)
    db.flush()
    return {"event_id": str(event.id), "title": validated.title, "date": date,
            "start_time": start_time, "end_time": end_time}


def execute_calendar_approval(db: Session, user_id: UUID, approval: UserApproval) -> Dict[str, Any]:
    """Execută o acțiune aprobată de utilizator. Re-validează, deoarece calendarul s-ar fi putut
    schimba între propunere și aprobare."""
    payload = json.loads(approval.action_payload)
    return create_event_checked(db, user_id, approval.workflow_id, payload["title"], payload["date"],
                                payload["start_time"], payload["end_time"])


def describe_approval(approval: UserApproval) -> Dict[str, Any]:
    """Forma trimisă frontend-ului pentru cardul de aprobare."""
    try:
        payload = json.loads(approval.action_payload)
    except (TypeError, ValueError):
        payload = {"raw": approval.action_payload}
    return {"id": str(approval.id), "action_type": approval.action_type,
            "status": approval.status, "payload": payload}
