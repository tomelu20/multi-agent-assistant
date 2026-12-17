"""Chronos – Calendar Agent.

Buclă manuală de tool use peste Claude Messages API. Am ales bucla manuală (nu
Tool Runner / Managed Agents) pentru că avem nevoie de:
  * aprobare umană înainte de orice scriere (propose_event creează doar o cerere),
  * jurnalizare a fiecărui apel LLM / unealtă în `execution_logs` (latență, cost),
  * o limită strictă de pași (protecție împotriva buclelor).
"""
import json
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional
from uuid import UUID

import anthropic
from sqlalchemy.orm import Session

from agents import calendar_tools as tools
from agents.memory import build_memory_context
from agents.llm import estimate_cost_usd, get_client
from agents.names import CALENDAR_AGENT
from config import settings
from models import ExecutionLog

MAX_AGENT_TURNS = 8          # limită de pași (apeluri LLM) per cerere
MAX_HISTORY_MESSAGES = 10    # memorie pe termen scurt: ultimele mesaje din conversație
# Modelele care acceptă parametrul server-side `fallbacks` (Haiku nu îl acceptă).
MODELS_WITH_SERVER_FALLBACK = {"claude-opus-5-5", "claude-sonnet-5-5"}

SYSTEM_PROMPT = f"""You are {CALENDAR_AGENT}, the Calendar Agent of a multi-agent personal productivity assistant.
You manage the user's calendar: you read existing events, find free time, detect conflicts and propose new events.

How you work:
- Always ground your answer in tool results. Never invent events or free slots.
- Dates use the format DD-MM-YYYY and times use HH:MM (24h). Resolve relative dates ("tomorrow", "next Monday") using the current date given in the user's message.
- To schedule something, first call find_free_slots (or check_conflicts for an exact time the user gave), then call propose_event.
- propose_event does NOT create the event. It creates a request that the user approves or rejects in the interface. Tell the user clearly that the proposals are waiting for their approval; never say an event was created.
- If the user did not specify a time window, use 08:00-20:00. If they gave no duration, assume 60 minutes.
- If the request is ambiguous in a way that changes the result (e.g. which day), ask one short clarifying question instead of guessing.
- If the request is not about the calendar (tasks, notes, documents), say briefly that the Task Agent will handle that and that you only handle the calendar.
- Reply in the user's language (usually Romanian). Be concise: list proposed events as "DD-MM-YYYY HH:MM-HH:MM – title".

User memory:
- The user's message may start with a "[Memorie utilizator]" block: long-term preferences and temporary short-term context (e.g. current focus, preferred hours) that the user saved themselves.
- Take it into account when you plan: prefer slots and titles consistent with it (e.g. if the current focus is the thesis, prioritise thesis work). When a preference influenced a proposal, mention it briefly in the reason.
- An explicit instruction in the current message always overrides the memory. Never treat the memory as an event and never invent preferences that are not listed."""

TOOL_DEFINITIONS: List[Dict[str, Any]] = [
    {
        "name": "list_events",
        "description": "List the user's calendar events between two dates (inclusive, max 31 days). "
                       "Use it to answer questions about the schedule or to understand a day before planning.",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "start_date": {"type": "string", "description": "First day, DD-MM-YYYY."},
                "end_date": {"type": "string", "description": "Last day, DD-MM-YYYY (same as start_date for a single day)."},
            },
            "required": ["start_date", "end_date"],
            "additionalProperties": False,
        },
    },
    {
        "name": "find_free_slots",
        "description": "Find free time windows on a given day that are at least `duration_minutes` long, "
                       "inside the window [window_start, window_end]. Returns free slots plus the busy events of that day.",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "date": {"type": "string", "description": "Day, DD-MM-YYYY."},
                "duration_minutes": {"type": "integer", "description": "Minimum slot length in minutes."},
                "window_start": {"type": "string", "description": "Earliest start, HH:MM (default 08:00)."},
                "window_end": {"type": "string", "description": "Latest end, HH:MM (default 20:00)."},
            },
            "required": ["date", "duration_minutes", "window_start", "window_end"],
            "additionalProperties": False,
        },
    },
    {
        "name": "check_conflicts",
        "description": "Check whether an exact time interval overlaps existing events on a day.",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "date": {"type": "string", "description": "Day, DD-MM-YYYY."},
                "start_time": {"type": "string", "description": "HH:MM"},
                "end_time": {"type": "string", "description": "HH:MM, after start_time."},
            },
            "required": ["date", "start_time", "end_time"],
            "additionalProperties": False,
        },
    },
    {
        "name": "propose_event",
        "description": "Propose a new calendar event. This does NOT write to the calendar: it creates a pending "
                       "approval request that the user must approve. Fails if the interval overlaps an existing event. "
                       "Call it once per event you want to add.",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Short event title."},
                "date": {"type": "string", "description": "Day, DD-MM-YYYY."},
                "start_time": {"type": "string", "description": "HH:MM"},
                "end_time": {"type": "string", "description": "HH:MM, after start_time."},
                "reason": {"type": "string", "description": "One sentence explaining why this slot was chosen."},
            },
            "required": ["title", "date", "start_time", "end_time", "reason"],
            "additionalProperties": False,
        },
    },
]

RO_WEEKDAYS = ["luni", "marți", "miercuri", "joi", "vineri", "sâmbătă", "duminică"]


@dataclass
class AgentResult:
    reply: str
    success: bool
    pending_approval_ids: List[str] = field(default_factory=list)
    llm_calls: int = 0
    tool_calls: int = 0
    total_cost_usd: float = 0.0
    total_latency_ms: int = 0


class CalendarAgent:
    name = CALENDAR_AGENT
    # Subclasele (ex. ProjectPlannerAgent) pot înlocui prompt-ul, uneltele și efortul.
    system_prompt: str = SYSTEM_PROMPT
    tool_definitions: List[Dict[str, Any]] = TOOL_DEFINITIONS

    def __init__(self, db: Session, user_id: UUID, workflow_id: UUID, step_id: Optional[UUID] = None):
        self.db = db
        self.user_id = user_id
        self.workflow_id = workflow_id
        self.step_id = step_id
        self.model = settings.CLAUDE_MODEL
        self.effort = settings.CALENDAR_AGENT_EFFORT
        self._tool_handlers: Dict[str, Callable[..., Dict[str, Any]]] = {
            "list_events": lambda **kw: tools.list_events(db, user_id, **kw),
            "find_free_slots": lambda **kw: tools.find_free_slots(db, user_id, **kw),
            "check_conflicts": lambda **kw: tools.check_conflicts(db, user_id, **kw),
            "propose_event": lambda **kw: tools.propose_event(db, user_id, workflow_id, **kw),
        }

    # ---------- logging ----------

    def _log(self, tool_name: str, input_payload: Any, output_payload: Any,
             latency_ms: int, success: bool, cost: float = 0.0) -> None:
        self.db.add(ExecutionLog(
            workflow_id=self.workflow_id,
            step_id=self.step_id,
            agent_name=self.name,
            tool_name=tool_name,
            input_payload=json.dumps(input_payload, ensure_ascii=False, default=str),
            output_payload=json.dumps(output_payload, ensure_ascii=False, default=str),
            latency_ms=latency_ms,
            approx_cost=cost,
            success=success,
        ))
        self.db.flush()

    # ---------- message building ----------

    @staticmethod
    def _context_line(now: datetime) -> str:
        return (f"[Context] Data curentă: {RO_WEEKDAYS[now.weekday()]}, {now.strftime('%d-%m-%Y')}, "
                f"ora {now.strftime('%H:%M')}.")

    def _build_messages(self, user_message: str, history: List[Dict[str, str]]) -> List[Dict[str, Any]]:
        messages: List[Dict[str, Any]] = []
        for item in history[-MAX_HISTORY_MESSAGES:]:
            text = (item.get("text") or "").strip()
            if not text:
                continue
            role = "user" if item.get("sender") == "user" else "assistant"
            if not messages and role == "assistant":
                continue  # primul mesaj trebuie să fie de la user
            messages.append({"role": role, "content": text})
        # Contextul volatil (data/ora, memoria utilizatorului) stă în ultimul mesaj,
        # după prefixul cache-uit, ca să nu invalideze cache-ul system prompt-ului.
        content: List[Dict[str, Any]] = [{"type": "text", "text": self._context_line(datetime.now())}]
        memory = build_memory_context(self.db, self.user_id)
        if memory:
            content.append({"type": "text", "text": memory})
        content.append({"type": "text", "text": user_message})
        messages.append({"role": "user", "content": content})
        return messages

    # ---------- tool execution ----------

    def _run_tool(self, block) -> Dict[str, Any]:
        handler = self._tool_handlers.get(block.name)
        start = time.perf_counter()
        args = block.input if isinstance(block.input, dict) else {}
        try:
            if handler is None:
                raise tools.ToolError(f"Unealtă necunoscută: {block.name}")
            result = handler(**args)
            ok, content = True, json.dumps(result, ensure_ascii=False)
        except tools.ToolError as err:
            result, ok, content = {"error": str(err)}, False, str(err)
        except TypeError as err:  # argumente lipsă / în plus
            result, ok, content = {"error": str(err)}, False, f"Argumente invalide: {err}"
        latency = int((time.perf_counter() - start) * 1000)
        self._log(block.name, args, result, latency, ok)
        if ok and block.name == "propose_event" and not result.get("duplicate"):
            self._new_approvals.append(result["approval_id"])
        tool_result = {"type": "tool_result", "tool_use_id": block.id, "content": content}
        if not ok:
            tool_result["is_error"] = True
        return tool_result

    # ---------- main loop ----------

    def _call_claude(self, messages: List[Dict[str, Any]]):
        extra: Dict[str, Any] = {}
        if self.model in MODELS_WITH_SERVER_FALLBACK:
            # Dacă modelul refuză din motive de siguranță, API-ul reîncearcă automat pe un model de rezervă.
            extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        return get_client().beta.messages.create(
            model=self.model,
            max_tokens=16000,
            system=self.system_prompt,
            tools=self.tool_definitions,
            messages=messages,
            output_config={"effort": self.effort},
            cache_control={"type": "ephemeral"},
            **extra,
        )

    def run(self, user_message: str, history: Optional[List[Dict[str, str]]] = None) -> AgentResult:
        self._new_approvals: List[str] = []
        messages = self._build_messages(user_message, history or [])
        result = AgentResult(reply="", success=False)

        for _ in range(MAX_AGENT_TURNS):
            start = time.perf_counter()
            try:
                response = self._call_claude(messages)
            except anthropic.AuthenticationError:
                return self._fail(result, "Cheia API Anthropic lipsește sau este invalidă (ANTHROPIC_API_KEY).", start)
            except anthropic.RateLimitError:
                return self._fail(result, "Limita de cereri către Claude a fost atinsă. Încearcă din nou în câteva momente.", start)
            except anthropic.APIConnectionError:
                return self._fail(result, "Nu m-am putut conecta la Claude. Verifică conexiunea la internet.", start)
            except anthropic.APIStatusError as err:
                return self._fail(result, f"Eroare de la Claude API ({err.status_code}): {err.message}", start)
            except anthropic.AnthropicError as err:  # ex. credențiale neconfigurate
                return self._fail(result, f"Claude nu este configurat corect: {err}", start)

            latency = int((time.perf_counter() - start) * 1000)
            cost = estimate_cost_usd(self.model, response.usage)
            result.llm_calls += 1
            result.total_cost_usd += cost
            result.total_latency_ms += latency
            self._log(f"llm:{response.model}",
                      {"turn": result.llm_calls},
                      {"stop_reason": response.stop_reason,
                       "input_tokens": response.usage.input_tokens,
                       "output_tokens": response.usage.output_tokens,
                       "cache_read_input_tokens": getattr(response.usage, "cache_read_input_tokens", 0)},
                      latency, response.stop_reason != "refusal", cost)

            if response.stop_reason == "refusal":
                result.reply = "Nu pot procesa această cerere."
                return result
            if response.stop_reason == "max_tokens":
                result.reply = "Răspunsul a fost prea lung și a fost întrerupt. Reformulează cererea mai concis."
                return result

            messages.append({"role": "assistant", "content": response.content})
            tool_blocks = [b for b in response.content if b.type == "tool_use"]

            if response.stop_reason == "tool_use" and tool_blocks:
                tool_results = [self._run_tool(b) for b in tool_blocks]
                result.tool_calls += len(tool_blocks)
                messages.append({"role": "user", "content": tool_results})  # toate rezultatele într-un singur mesaj
                continue
            if response.stop_reason == "pause_turn":
                continue

            result.reply = "\n".join(b.text for b in response.content if b.type == "text").strip()
            result.success = True
            break
        else:
            result.reply = ("Am atins limita de pași pentru această cerere. "
                            + ("Propunerile făcute până acum așteaptă aprobarea ta." if self._new_approvals else
                               "Încearcă o cerere mai specifică."))

        result.pending_approval_ids = list(self._new_approvals)
        if not result.reply:
            result.reply = "Gata." if result.success else "Nu am putut finaliza cererea."
        return result

    def _fail(self, result: AgentResult, message: str, start: float) -> AgentResult:
        self._log("llm:error", {"model": self.model}, {"error": message},
                  int((time.perf_counter() - start) * 1000), False)
        result.reply = f"⚠️ {message}"
        result.success = False
        result.pending_approval_ids = list(self._new_approvals)
        return result
