"""Maestro – Project Planner Agent („Get My Project Done”).

Utilizatorul descrie un proiect și un termen limită. Maestro citește calendarul (aceleași unelte
ca Chronos), împarte proiectul în sesiuni de lucru și trimite planul complet prin `submit_plan`.

Planul este doar o CIORNĂ: nu se scrie nimic în calendar. Utilizatorul discută cu agentul
(„fără weekend”, „sesiuni mai scurte”...), agentul regenerează planul, iar sesiunile ajung în
calendar abia când utilizatorul apasă „Aprobă planul” (vezi routes/project_routes.py).

Reutilizează bucla de tool use, jurnalizarea și tratarea erorilor din CalendarAgent.
"""
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from agents import calendar_tools as tools
from agents.calendar_agent import CalendarAgent, RO_WEEKDAYS
from agents.memory import build_memory_context
from agents.names import PLANNER_AGENT
from config import settings
from models import CalendarEvent

MAX_SCHEDULE_DAYS = 370
MAX_SESSIONS = 150
MIN_SESSION_MIN = 15
MAX_SESSION_MIN = 8 * 60
MAX_HISTORY_MESSAGES = 30

SYSTEM_PROMPT = f"""You are {PLANNER_AGENT}, the Project Planner Agent of a multi-agent personal productivity assistant.
The user describes a project and a deadline. Your job is to split the project into concrete work sessions and place
them in the user's calendar so the project is finished by the deadline.

How you work:
- Always call get_busy_schedule for the period from today to the deadline before planning, so sessions never overlap
  existing events. Use find_free_slots only if you need detail about a specific day.
- Break the project into meaningful milestones (research, design, implementation, review, buffer...). Every session gets
  a short, specific title that says what will be done in it (e.g. "Capitolul 2 – redactare secțiunea 2.1"), not "Lucru la proiect".
- Estimate the total effort realistically from the description (or use the user's estimate if given). Spread the work
  evenly, keep a small buffer before the deadline, and do not place sessions in the past.
- Respect the user's preferences (allowed days, time window, session length, breaks) and anything they said in the
  conversation. Default when nothing is specified: sessions of the preferred length inside the preferred time window,
  at most one or two sessions per day.
- When you have a plan, call submit_plan with the COMPLETE list of sessions (it replaces the previous plan entirely).
  If submit_plan returns errors, fix them and call it again.
- submit_plan does NOT write to the calendar. The user must approve the plan in the interface. Never say the sessions
  were added to the calendar.
- When the user asks for changes (e.g. "nu vreau să lucrez în weekend", "doar dimineața", "sesiuni de o oră"),
  regenerate the whole plan with submit_plan, then briefly say what changed. If the user only asks a question, answer
  it without resubmitting.
- If the deadline is impossible with the user's constraints, still submit the best possible plan and say clearly how
  many hours are missing and what they could relax.
- Reply in the user's language (usually Romanian). Keep the reply short: 2-5 sentences with the overall strategy
  (number of sessions, total hours, rhythm per week). Do not list every session – the interface shows the plan.

User memory:
- The message may contain a "[Memorie utilizator]" block with preferences the user saved. Take them into account;
  explicit instructions in the conversation override them."""

_SESSION_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string", "description": "Short, specific title of what is done in this session."},
        "date": {"type": "string", "description": "Day, DD-MM-YYYY."},
        "start_time": {"type": "string", "description": "HH:MM (24h)."},
        "end_time": {"type": "string", "description": "HH:MM, after start_time, same day."},
        "milestone": {"type": "string", "description": "Milestone / phase this session belongs to."},
    },
    "required": ["title", "date", "start_time", "end_time", "milestone"],
    "additionalProperties": False,
}

TOOL_DEFINITIONS: List[Dict[str, Any]] = [
    {
        "name": "get_busy_schedule",
        "description": "Return the user's existing calendar events between two dates (inclusive), grouped by day. "
                       f"Only days with events are listed. Max {MAX_SCHEDULE_DAYS} days.",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "start_date": {"type": "string", "description": "First day, DD-MM-YYYY."},
                "end_date": {"type": "string", "description": "Last day, DD-MM-YYYY."},
            },
            "required": ["start_date", "end_date"],
            "additionalProperties": False,
        },
    },
    {
        "name": "find_free_slots",
        "description": "Find free windows of at least `duration_minutes` on one day inside [window_start, window_end].",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "date": {"type": "string", "description": "Day, DD-MM-YYYY."},
                "duration_minutes": {"type": "integer", "description": "Minimum slot length in minutes."},
                "window_start": {"type": "string", "description": "HH:MM"},
                "window_end": {"type": "string", "description": "HH:MM"},
            },
            "required": ["date", "duration_minutes", "window_start", "window_end"],
            "additionalProperties": False,
        },
    },
    {
        "name": "submit_plan",
        "description": "Submit the complete project plan as a DRAFT shown to the user for approval. Replaces any previous "
                       "plan. Nothing is written to the calendar. Fails with a list of errors if a session is in the "
                       "past, after the deadline, overlaps an existing event or another session.",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "summary": {"type": "string", "description": "1-3 sentences: the strategy of the plan."},
                "estimated_hours": {"type": "number", "description": "Total estimated effort for the project, in hours."},
                "sessions": {"type": "array", "items": _SESSION_SCHEMA,
                             "description": f"All work sessions, chronological. Max {MAX_SESSIONS}."},
                "warnings": {"type": "array", "items": {"type": "string"},
                             "description": "Risks or unmet constraints (empty list if none)."},
            },
            "required": ["summary", "estimated_hours", "sessions", "warnings"],
            "additionalProperties": False,
        },
    },
]


def _fmt(dt: datetime) -> str:
    return dt.strftime(tools.DATE_FMT)


def get_busy_schedule(db: Session, user_id: UUID, start_date: str, end_date: str) -> Dict[str, Any]:
    start = tools._parse_date(start_date, "start_date")
    end = tools._parse_date(end_date, "end_date")
    if end < start:
        raise tools.ToolError("'end_date' trebuie să fie după sau egală cu 'start_date'.")
    if (end - start).days + 1 > MAX_SCHEDULE_DAYS:
        raise tools.ToolError(f"Intervalul maxim este de {MAX_SCHEDULE_DAYS} de zile.")

    days = [_fmt(start + timedelta(days=i)) for i in range((end - start).days + 1)]
    rows: List[CalendarEvent] = []
    for i in range(0, len(days), 500):  # limită de parametri SQL Server
        rows += (db.query(CalendarEvent)
                 .filter(CalendarEvent.user_id == user_id, CalendarEvent.event_date.in_(days[i:i + 500]))
                 .all())

    by_day: Dict[str, Dict[str, Any]] = {}
    for ev in sorted((tools._to_timed(r) for r in rows), key=lambda e: (e.date, e.start or "")):
        day = by_day.setdefault(ev.date, {
            "date": ev.date,
            "weekday": RO_WEEKDAYS[tools._parse_date(ev.date).weekday()],
            "busy": [], "all_day": [],
        })
        if ev.all_day:
            day["all_day"].append(ev.title)
        else:
            day["busy"].append(f"{ev.start}-{ev.end} {ev.title}")
    ordered = sorted(by_day.values(), key=lambda d: tools._parse_date(d["date"]))
    return {"start_date": start_date, "end_date": end_date, "days_with_events": ordered,
            "note": "Zilele care nu apar sunt complet libere. Evenimentele «all_day» nu blochează intervale orare."}


def validate_plan_sessions(db: Session, user_id: UUID, deadline: str, sessions: List[Dict[str, Any]],
                           now: Optional[datetime] = None) -> List[str]:
    """Verifică sesiunile; returnează lista de erori (goală = plan valid)."""
    now = now or datetime.now()
    deadline_dt = tools._parse_date(deadline, "deadline")
    errors: List[str] = []
    if not sessions:
        return ["Planul trebuie să conțină cel puțin o sesiune."]
    if len(sessions) > MAX_SESSIONS:
        return [f"Prea multe sesiuni ({len(sessions)}); maximul este {MAX_SESSIONS}."]

    events_cache: Dict[str, List[tools.TimedEvent]] = {}
    accepted: Dict[str, List[tuple]] = {}
    for idx, s in enumerate(sessions, start=1):
        label = f"Sesiunea {idx} ({s.get('date')} {s.get('start_time')}-{s.get('end_time')})"
        try:
            day = tools._parse_date(s.get("date"), "date")
            tools._parse_time(s.get("start_time"), "start_time")
            tools._parse_time(s.get("end_time"), "end_time")
        except tools.ToolError as err:
            errors.append(f"{label}: {err}")
            continue
        start_m, end_m = tools._minutes(s["start_time"]), tools._minutes(s["end_time"])
        if not (s.get("title") or "").strip():
            errors.append(f"{label}: titlul lipsește.")
        if end_m <= start_m:
            errors.append(f"{label}: ora de final trebuie să fie după ora de început.")
            continue
        if not MIN_SESSION_MIN <= end_m - start_m <= MAX_SESSION_MIN:
            errors.append(f"{label}: durata trebuie să fie între {MIN_SESSION_MIN} și {MAX_SESSION_MIN} minute.")
        if day > deadline_dt:
            errors.append(f"{label}: este după termenul limită ({deadline}).")
        session_start = day + timedelta(minutes=start_m)
        if session_start < now:
            errors.append(f"{label}: este în trecut (acum este {now.strftime('%d-%m-%Y %H:%M')}).")
        if s["date"] not in events_cache:
            events_cache[s["date"]] = tools._events_on(db, user_id, s["date"])
        conflicts = tools._overlapping(events_cache[s["date"]], s["start_time"], s["end_time"])
        if conflicts:
            errors.append(f"{label}: se suprapune cu " + ", ".join(
                f"«{c.title}» {c.start}-{c.end}" for c in conflicts))
        for (o_start, o_end, o_idx) in accepted.get(s["date"], []):
            if start_m < o_end and o_start < end_m:
                errors.append(f"{label}: se suprapune cu sesiunea {o_idx}.")
        accepted.setdefault(s["date"], []).append((start_m, end_m, idx))
    return errors


def _session_sort_key(s: Dict[str, Any]):
    return (datetime.strptime(s["date"], tools.DATE_FMT), s["start_time"])


def summarize_plan(plan: Optional[Dict[str, Any]]) -> Optional[str]:
    """Planul curent, compact, pentru contextul agentului."""
    if not plan or not plan.get("sessions"):
        return None
    lines = [f"Rezumat: {plan.get('summary', '')}",
             f"Efort estimat: {plan.get('estimated_hours')} ore, {len(plan['sessions'])} sesiuni:"]
    for s in plan["sessions"]:
        wd = RO_WEEKDAYS[datetime.strptime(s["date"], tools.DATE_FMT).weekday()]
        lines.append(f"- {wd} {s['date']} {s['start_time']}-{s['end_time']} [{s.get('milestone', '')}] {s['title']}")
    return "\n".join(lines)


class ProjectPlannerAgent(CalendarAgent):
    name = PLANNER_AGENT
    system_prompt = SYSTEM_PROMPT
    tool_definitions = TOOL_DEFINITIONS

    def __init__(self, db: Session, user_id: UUID, workflow_id: UUID, *, title: str, description: str,
                 deadline: str, preferences: Dict[str, Any], current_plan: Optional[Dict[str, Any]]):
        super().__init__(db, user_id, workflow_id)
        self.effort = settings.PROJECT_AGENT_EFFORT
        self.title = title
        self.description = description
        self.deadline = deadline
        self.preferences = preferences or {}
        self.current_plan = current_plan
        self.submitted_plan: Optional[Dict[str, Any]] = None
        self._tool_handlers = {
            "get_busy_schedule": lambda **kw: get_busy_schedule(db, user_id, **kw),
            "find_free_slots": lambda **kw: tools.find_free_slots(db, user_id, **kw),
            "submit_plan": self._submit_plan,
        }

    # ---------- tools ----------

    def _submit_plan(self, summary: str, estimated_hours: float, sessions: List[Dict[str, Any]],
                     warnings: List[str]) -> Dict[str, Any]:
        errors = validate_plan_sessions(self.db, self.user_id, self.deadline, sessions)
        if errors:
            raise tools.ToolError("Planul NU a fost salvat. Corectează și retrimite planul complet:\n- "
                                  + "\n- ".join(errors[:25]))
        clean = sorted(({
            "title": s["title"].strip()[:150],
            "date": s["date"], "start_time": s["start_time"], "end_time": s["end_time"],
            "milestone": (s.get("milestone") or "").strip()[:100],
        } for s in sessions), key=_session_sort_key)
        planned_minutes = sum(tools._minutes(s["end_time"]) - tools._minutes(s["start_time"]) for s in clean)
        self.submitted_plan = {
            "summary": summary.strip(),
            "estimated_hours": estimated_hours,
            "planned_hours": round(planned_minutes / 60, 2),
            "sessions": clean,
            "warnings": [w for w in warnings if w and w.strip()],
            "generated_at": datetime.now().isoformat(timespec="seconds"),
        }
        return {"status": "draft_saved", "sessions": len(clean), "planned_hours": self.submitted_plan["planned_hours"],
                "note": "Planul este o ciornă; utilizatorul trebuie să-l aprobe în interfață."}

    # ---------- context ----------

    def _project_context(self, now: datetime) -> str:
        p = self.preferences
        deadline_dt = datetime.strptime(self.deadline, tools.DATE_FMT)
        lines = [
            "[Proiect]",
            f"Titlu: {self.title}",
            f"Descriere: {self.description}",
            f"Termen limită: {RO_WEEKDAYS[deadline_dt.weekday()]}, {self.deadline} "
            f"({(deadline_dt.date() - now.date()).days} zile de azi)",
            "Preferințe inițiale:",
            f"- efort estimat de utilizator: {p.get('estimated_hours') or 'necunoscut – estimează tu'} ore",
            f"- durata preferată a unei sesiuni: {p.get('session_minutes') or 120} minute",
            f"- interval orar preferat: {p.get('window_start') or '09:00'}-{p.get('window_end') or '20:00'}",
            f"- lucrează în weekend: {'da' if p.get('weekends', True) else 'nu'}",
        ]
        if (p.get("notes") or "").strip():
            lines.append(f"- alte note: {p['notes'].strip()}")
        current = summarize_plan(self.current_plan)
        lines.append("[Planul curent propus (ciornă)]\n" + current if current else "[Planul curent] încă nu există.")
        return "\n".join(lines)

    def _build_messages(self, user_message: str, history: List[Dict[str, str]]) -> List[Dict[str, Any]]:
        messages: List[Dict[str, Any]] = []
        for item in history[-MAX_HISTORY_MESSAGES:]:
            text = (item.get("text") or "").strip()
            if not text:
                continue
            role = "user" if item.get("sender") == "user" else "assistant"
            if not messages and role == "assistant":
                continue
            if messages and messages[-1]["role"] == role:
                messages[-1]["content"] += "\n\n" + text
            else:
                messages.append({"role": role, "content": text})
        now = datetime.now()
        content: List[Dict[str, Any]] = [
            {"type": "text", "text": self._context_line(now)},
            {"type": "text", "text": self._project_context(now)},
        ]
        memory = build_memory_context(self.db, self.user_id)
        if memory:
            content.append({"type": "text", "text": memory})
        content.append({"type": "text", "text": user_message})
        if messages and messages[-1]["role"] == "user":
            messages[-1] = {"role": "user", "content": [{"type": "text", "text": messages[-1]["content"]}] + content}
        else:
            messages.append({"role": "user", "content": content})
        return messages
