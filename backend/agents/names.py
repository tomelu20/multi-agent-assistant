"""Numele agenților din sistem (folosite în loguri, pași de planificare și UI).

Sunt definite într-un singur loc ca să rămână consecvente între backend,
baza de date (execution_logs.agent_name, planner_steps.assigned_role) și frontend.
"""

# Orchestratorul: descompune cererea în pași și îi atribuie agenților (neimplementat încă).
PLANNER_AGENT = "Maestro"
# Agentul de calendar: citește evenimente, găsește intervale libere, propune evenimente.
CALENDAR_AGENT = "Chronos"
# Agentul de task-uri și notițe (neimplementat încă).
TASK_AGENT = "Scribe"

# Poarta de aprobare umană (logică deterministă, nu un LLM).
APPROVAL_GATE = "Human Approval Gate"

AGENT_DESCRIPTIONS = {
    PLANNER_AGENT: "Planner Agent – descompune obiectivele în pași",
    CALENDAR_AGENT: "Calendar Agent – evenimente și intervale libere",
    TASK_AGENT: "Task Agent – task-uri din notițe",
}
