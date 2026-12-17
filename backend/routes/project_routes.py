"""Get My Project Done – proiecte planificate de Maestro.

Flux:
  1. POST /api/projects            -> proiect nou; Maestro generează un plan (ciornă).
  2. POST /api/projects/{id}/messages -> discuție cu agentul; la cerere regenerează planul.
  3. POST /api/projects/{id}/approve  -> abia acum sesiunile se scriu în calendar (+ Google Calendar).
  4. POST /api/projects/{id}/reopen   -> scoate din calendar sesiunile viitoare și revine la ciornă.
"""
import json
from datetime import datetime
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from agents import calendar_tools
from agents.names import APPROVAL_GATE, PLANNER_AGENT, PROJECT_WORKFLOW_PREFIX
from agents.project_planner_agent import ProjectPlannerAgent, validate_plan_sessions
from database import get_db
from models import CalendarEvent, ExecutionLog, PlannerStep, ProjectPlan, User, Workflow
from routes.calendar_routes import get_current_user
from services import google_calendar

router = APIRouter(prefix="/api/projects", tags=["Get My Project Done"])

DATE_FMT = "%d-%m-%Y"


# ---------- schemas ----------

def _check_hhmm(value: Optional[str]) -> Optional[str]:
    if value in (None, ""):
        return None
    try:
        if datetime.strptime(value, "%H:%M").strftime("%H:%M") != value:
            raise ValueError
    except ValueError:
        raise ValueError("Ora trebuie să fie în formatul HH:MM.")
    return value


def _check_deadline(value: str) -> str:
    try:
        deadline = datetime.strptime(value, DATE_FMT)
    except ValueError:
        raise ValueError("Termenul limită trebuie să fie în formatul DD-MM-YYYY.")
    if deadline.date() < datetime.now().date():
        raise ValueError("Termenul limită nu poate fi în trecut.")
    return value


class ProjectCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    description: str = Field(..., min_length=1, max_length=8000)
    deadline: str
    estimated_hours: Optional[float] = Field(None, gt=0, le=2000)
    session_minutes: Optional[int] = Field(120, ge=15, le=480)
    window_start: Optional[str] = "09:00"
    window_end: Optional[str] = "20:00"
    weekends: bool = True
    notes: Optional[str] = Field(None, max_length=2000)

    @field_validator("deadline")
    @classmethod
    def _deadline(cls, v):
        return _check_deadline(v)

    @field_validator("window_start", "window_end")
    @classmethod
    def _times(cls, v):
        return _check_hhmm(v)


class ProjectUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = Field(None, min_length=1, max_length=8000)
    deadline: Optional[str] = None

    @field_validator("deadline")
    @classmethod
    def _deadline(cls, v):
        return None if v is None else _check_deadline(v)


class ProjectMessage(BaseModel):
    text: str = Field(..., min_length=1, max_length=4000)


# ---------- helpers ----------

def _loads(raw: Optional[str], default):
    try:
        return json.loads(raw) if raw else default
    except (TypeError, ValueError):
        return default


def _get_project(db: Session, project_id: UUID, user: User) -> ProjectPlan:
    project = (db.query(ProjectPlan)
               .filter(ProjectPlan.id == project_id, ProjectPlan.user_id == user.id)
               .first())
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proiectul nu a fost găsit.")
    return project


def _serialize(project: ProjectPlan, include_details: bool = True) -> Dict[str, Any]:
    plan = _loads(project.plan, None)
    data = {
        "id": str(project.id),
        "title": project.title,
        "deadline": project.deadline,
        "status": project.status,
        "sessions_count": len(plan["sessions"]) if plan else 0,
        "planned_hours": plan.get("planned_hours") if plan else 0,
        "created_at": project.created_at.isoformat() if project.created_at else None,
        "approved_at": project.approved_at.isoformat() if project.approved_at else None,
    }
    if include_details:
        data.update({
            "description": project.description,
            "preferences": _loads(project.preferences, {}),
            "plan": plan,
            "messages": _loads(project.messages, []),
        })
    return data


def _append_message(project: ProjectPlan, sender: str, text: str, **extra) -> None:
    messages = _loads(project.messages, [])
    messages.append({"sender": sender, "text": text, "at": datetime.now().isoformat(timespec="seconds"), **extra})
    project.messages = json.dumps(messages, ensure_ascii=False)


def _run_agent(db: Session, project: ProjectPlan, user_text: str) -> Dict[str, Any]:
    """Rulează Maestro pe proiect, salvează mesajele și (dacă e cazul) noul plan."""
    history = _loads(project.messages, [])
    _append_message(project, "user", user_text)

    workflow = db.query(Workflow).filter(Workflow.id == project.workflow_id).first()
    step = PlannerStep(
        workflow_id=project.workflow_id,
        step_number=len(workflow.planner_steps or []) + 1 if workflow else 1,
        description=f"Planificare proiect: {user_text[:500]}",
        assigned_role=PLANNER_AGENT,
        status="running",
    )
    db.add(step)
    db.flush()

    agent = ProjectPlannerAgent(
        db, user_id=project.user_id, workflow_id=project.workflow_id,
        title=project.title, description=project.description, deadline=project.deadline,
        preferences=_loads(project.preferences, {}), current_plan=_loads(project.plan, None),
    )
    agent.step_id = step.id
    result = agent.run(user_text, history)

    plan_updated = agent.submitted_plan is not None
    if plan_updated:
        project.plan = json.dumps(agent.submitted_plan, ensure_ascii=False)
    step.status = "completed" if result.success else "failed"
    if workflow is not None:
        workflow.status = "pending_approval" if project.plan else ("completed" if result.success else "failed")

    _append_message(project, "assistant", result.reply, plan_updated=plan_updated)
    db.commit()
    db.refresh(project)
    return {
        "success": result.success,
        "plan_updated": plan_updated,
        "metrics": {
            "llm_calls": result.llm_calls,
            "tool_calls": result.tool_calls,
            "latency_ms": result.total_latency_ms,
            "approx_cost_usd": round(result.total_cost_usd, 6),
        },
    }


# ---------- endpoints ----------

@router.get("")
def list_projects(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    projects = (db.query(ProjectPlan)
                .filter(ProjectPlan.user_id == current_user.id)
                .order_by(ProjectPlan.created_at.desc())
                .all())
    return [_serialize(p, include_details=False) for p in projects]


@router.get("/{project_id}")
def get_project(project_id: UUID, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return _serialize(_get_project(db, project_id, current_user))


@router.post("", status_code=status.HTTP_201_CREATED)
def create_project(payload: ProjectCreate, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_user)):
    if payload.window_start and payload.window_end and payload.window_end <= payload.window_start:
        raise HTTPException(status_code=422, detail="Sfârșitul intervalului orar trebuie să fie după început.")

    workflow = Workflow(user_id=current_user.id, raw_request=f"{PROJECT_WORKFLOW_PREFIX} {payload.title.strip()}",
                        status="running")
    db.add(workflow)
    db.flush()

    preferences = {
        "estimated_hours": payload.estimated_hours,
        "session_minutes": payload.session_minutes,
        "window_start": payload.window_start or "09:00",
        "window_end": payload.window_end or "20:00",
        "weekends": payload.weekends,
        "notes": (payload.notes or "").strip(),
    }
    project = ProjectPlan(
        user_id=current_user.id, workflow_id=workflow.id,
        title=payload.title.strip(), description=payload.description.strip(), deadline=payload.deadline,
        preferences=json.dumps(preferences, ensure_ascii=False), messages="[]", status="draft",
    )
    db.add(project)
    db.commit()
    db.refresh(project)

    run = _run_agent(db, project, "Creează un plan de lucru pentru acest proiect, astfel încât să fie gata "
                                  f"până la termenul limită ({project.deadline}).")
    return {**_serialize(project), **run}


@router.patch("/{project_id}")
def update_project(project_id: UUID, payload: ProjectUpdate, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_user)):
    project = _get_project(db, project_id, current_user)
    changes = []
    if payload.title and payload.title.strip() != project.title:
        project.title = payload.title.strip()
        changes.append(f"titlul este acum «{project.title}»")
    if payload.description and payload.description.strip() != project.description:
        project.description = payload.description.strip()
        changes.append("descrierea a fost actualizată")
    if payload.deadline and payload.deadline != project.deadline:
        project.deadline = payload.deadline
        changes.append(f"noul termen limită este {project.deadline}")
    if changes:
        _append_message(project, "system", "ℹ️ Proiect actualizat: " + "; ".join(changes) + ".")
    db.commit()
    db.refresh(project)
    return _serialize(project)


@router.post("/{project_id}/messages")
def send_project_message(project_id: UUID, payload: ProjectMessage, db: Session = Depends(get_db),
                         current_user: User = Depends(get_current_user)):
    project = _get_project(db, project_id, current_user)
    if project.status == "approved":
        raise HTTPException(status_code=409, detail="Planul a fost deja aprobat. Apasă «Replanifică» ca să-l modifici.")
    run = _run_agent(db, project, payload.text.strip())
    return {**_serialize(project), **run}


@router.post("/{project_id}/approve")
def approve_project_plan(project_id: UUID, db: Session = Depends(get_db),
                         current_user: User = Depends(get_current_user)):
    """Human-in-the-loop: abia aici sesiunile planului devin evenimente în calendar."""
    project = _get_project(db, project_id, current_user)
    if project.status == "approved":
        raise HTTPException(status_code=409, detail="Planul a fost deja aprobat.")
    plan = _loads(project.plan, None)
    if not plan or not plan.get("sessions"):
        raise HTTPException(status_code=400, detail="Nu există încă un plan de aprobat.")

    # Sesiunile care între timp au ajuns în trecut sunt sărite; restul se re-verifică la creare.
    now = datetime.now()
    created: List[Dict[str, Any]] = []
    skipped: List[str] = []
    for session in plan["sessions"]:
        label = f"{session['date']} {session['start_time']}-{session['end_time']} – {session['title']}"
        if validate_plan_sessions(db, project.user_id, "31-12-9999", [session], now=now):
            past = datetime.strptime(f"{session['date']} {session['start_time']}", f"{DATE_FMT} %H:%M") < now
            skipped.append(f"{label} ({'în trecut' if past else 'se suprapune cu un eveniment nou'})")
            continue
        title = f"{project.title} – {session['title']}"[:200]
        try:
            event = calendar_tools.create_event_checked(db, project.user_id, project.workflow_id, title,
                                                        session["date"], session["start_time"], session["end_time"])
            created.append(event)
        except calendar_tools.ToolError as err:
            skipped.append(f"{label} ({err})")

    db.add(ExecutionLog(
        workflow_id=project.workflow_id, agent_name=APPROVAL_GATE, tool_name="approve_project_plan",
        input_payload=json.dumps({"project_id": str(project.id), "sessions": len(plan["sessions"])}),
        output_payload=json.dumps({"created": len(created), "skipped": skipped}, ensure_ascii=False),
        success=bool(created),
    ))
    if created:
        project.status = "approved"
        project.approved_at = datetime.now()
        workflow = db.query(Workflow).filter(Workflow.id == project.workflow_id).first()
        if workflow is not None:
            workflow.status = "completed"
    db.commit()

    google_results = []
    for item in created:
        event = db.query(CalendarEvent).filter(CalendarEvent.id == UUID(item["event_id"])).first()
        if event is not None:
            google_results.append(google_calendar.push_event(db, event))
    if google_calendar.SYNCED in google_results:
        db.commit()

    lines = []
    if created:
        lines.append(f"✅ Plan aprobat! Am adăugat {len(created)} sesiuni în calendar.")
        if google_calendar.FAILED in google_results:
            lines.append("⚠️ Unele sesiuni nu au putut fi trimise în Google Calendar (Calendar → Sincronizează).")
        elif google_calendar.SYNCED in google_results:
            lines.append("📅 Sincronizate și în Google Calendar.")
    else:
        lines.append("⚠️ Nicio sesiune nu a putut fi adăugată. Cere-i agentului să regenereze planul.")
    if skipped:
        lines.append(f"Sesiuni sărite ({len(skipped)}):")
        lines += [f"• {s}" for s in skipped[:15]]
    _append_message(project, "system", "\n".join(lines))
    db.commit()
    db.refresh(project)
    return {**_serialize(project), "created": len(created), "skipped": skipped, "message": "\n".join(lines)}


def _future_project_events(db: Session, project: ProjectPlan) -> List[CalendarEvent]:
    today = datetime.now().date()
    events = (db.query(CalendarEvent)
              .filter(CalendarEvent.user_id == project.user_id, CalendarEvent.workflow_id == project.workflow_id)
              .all())
    return [e for e in events if datetime.strptime(e.event_date, DATE_FMT).date() >= today]


@router.post("/{project_id}/reopen")
def reopen_project(project_id: UUID, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Scoate din calendar sesiunile viitoare ale proiectului și readuce planul la stadiul de ciornă."""
    project = _get_project(db, project_id, current_user)
    if project.status != "approved":
        raise HTTPException(status_code=409, detail="Planul nu este aprobat.")
    events = _future_project_events(db, project)
    for event in events:
        google_calendar.delete_event(db, event)
        db.delete(event)
    project.status = "draft"
    project.approved_at = None
    _append_message(project, "system", f"↩️ Am scos {len(events)} sesiuni viitoare din calendar. "
                                       "Planul este din nou o ciornă – spune-i agentului ce vrei să schimbi.")
    db.commit()
    db.refresh(project)
    return _serialize(project)


@router.delete("/{project_id}")
def delete_project(project_id: UUID, delete_events: bool = False, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_user)):
    project = _get_project(db, project_id, current_user)
    removed = 0
    if delete_events:
        for event in _future_project_events(db, project):
            google_calendar.delete_event(db, event)
            db.delete(event)
            removed += 1
    db.delete(project)
    db.commit()
    return {"success": True, "removed_events": removed}
