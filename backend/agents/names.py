"""Numele agenților din sistem (folosite în loguri, pași de planificare și UI)."""

# descompune cererea în pași și îi atribuie agenților (neimplementat încă).
PLANNER_AGENT = "Planner"
# citește evenimente, găsește intervale libere, propune evenimente.
CALENDAR_AGENT = "Scheduler"
# Agentul de task-uri și notițe (neimplementat încă).
TASK_AGENT = "TaskExtractor"

# Poarta de aprobare umană (logică deterministă, nu un LLM).
APPROVAL_GATE = "Human Approval Gate"

AGENT_DESCRIPTIONS = {
    PLANNER_AGENT: "Planner Agent – descompune obiectivele în pași",
    CALENDAR_AGENT: "Calendar Agent – evenimente și intervale libere",
    TASK_AGENT: "Task Agent – task-uri din notițe",
}
