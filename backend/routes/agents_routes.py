"""Informații publice despre agenți (modelul Claude folosit de fiecare), pentru etichetele din interfață.

Modelele vin din .env (CLAUDE_MODEL, EMAIL_AGENT_MODEL), deci frontend-ul nu mai are nimic scris de mână.
"""
import re

from fastapi import APIRouter

from agents.names import CALENDAR_AGENT, EMAIL_AGENT, PLANNER_AGENT
from config import settings

router = APIRouter(prefix="/api/agents", tags=["Agents"])


def model_display_name(model_id: str) -> str:
    """`claude-haiku-5-5` -> `Claude Haiku 5.5`; ID-urile necunoscute sunt returnate neschimbate."""
    match = re.fullmatch(r"claude-([a-z]+)-(\d+)(?:-(\d+))?", model_id or "")
    if not match:
        return model_id
    family, major, minor = match.groups()
    return f"Claude {family.capitalize()} {major}{'.' + minor if minor else ''}"


def _agent(agent_id: str, name: str, model: str, effort: str) -> dict:
    return {"id": agent_id, "name": name, "model": model, "model_label": model_display_name(model), "effort": effort}


@router.get("")
def list_agents():
    email_model = settings.EMAIL_AGENT_MODEL or settings.CLAUDE_MODEL
    return {
        "calendar": _agent("calendar", CALENDAR_AGENT, settings.CLAUDE_MODEL, settings.CALENDAR_AGENT_EFFORT),
        "planner": _agent("planner", PLANNER_AGENT, settings.CLAUDE_MODEL, settings.PROJECT_AGENT_EFFORT),
        "email": _agent("email", EMAIL_AGENT, email_model, settings.EMAIL_AGENT_EFFORT),
    }
