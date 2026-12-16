"""Numele agenților din sistem (folosite în loguri, pași de planificare și UI)."""

# descompune cererea în pași și îi atribuie agenților (neimplementat încă).
PLANNER_AGENT = "Maestro"
# citește evenimente, găsește intervale libere, propune evenimente.
CALENDAR_AGENT = "Chronos"
# Agentul de task-uri și notițe (neimplementat încă).
TASK_AGENT = "Scribe"
# triază email-urile, le rezumă, sugerează răspunsuri și acțiuni.
EMAIL_AGENT = "Hermes"

# Poarta de aprobare umană (logică deterministă, nu un LLM).
APPROVAL_GATE = "Human Approval Gate"

# Workflow-urile tehnice ale asistentului de email (sincronizări, analize) au acest prefix
# în raw_request și nu apar în lista de conversații din chat.
EMAIL_WORKFLOW_PREFIX = "[email]"

AGENT_DESCRIPTIONS = {
    PLANNER_AGENT: "Planner Agent – descompune obiectivele în pași",
    CALENDAR_AGENT: "Calendar Agent – evenimente și intervale libere",
    TASK_AGENT: "Task Agent – task-uri din notițe",
    EMAIL_AGENT: "Email Agent – triaj, rezumate și răspunsuri sugerate",
}
