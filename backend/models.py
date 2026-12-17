import uuid
from datetime import datetime
from sqlalchemy import Column, Integer, Unicode, UnicodeText, Float, Boolean, DateTime, ForeignKey, LargeBinary, func
from sqlalchemy.dialects.mssql import UNIQUEIDENTIFIER
from sqlalchemy.orm import relationship
from database import Base

class User(Base):
    __tablename__ = 'users'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    name = Column(Unicode(100), nullable=False)
    surname = Column(Unicode(100), nullable=False)
    email = Column(Unicode(100), nullable=False)
    phone_number = Column(Unicode(100), nullable=False)
    password_hash = Column(Unicode(100), nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())

    workflows = relationship("Workflow", back_populates="user", cascade="all, delete")
    memories = relationship("UserMemory", back_populates="user", cascade="all, delete")

class Workflow(Base):
    __tablename__ = 'workflows'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    user_id = Column(UNIQUEIDENTIFIER, ForeignKey('users.id', ondelete="CASCADE"), nullable=False)
    raw_request = Column(UnicodeText, nullable=False)
    status = Column(Unicode(100), nullable=False, default='pending')
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())

    user = relationship("User", back_populates="workflows")
    planner_steps = relationship("PlannerStep", back_populates="workflow", cascade="all, delete")
    execution_logs = relationship("ExecutionLog", back_populates="workflow", cascade="all, delete")
    user_approvals = relationship("UserApproval", back_populates="workflow", cascade="all, delete")

class PlannerStep(Base):
    __tablename__ = 'planner_steps'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    workflow_id = Column(UNIQUEIDENTIFIER, ForeignKey('workflows.id', ondelete="CASCADE"), nullable=False)
    step_number = Column(Integer, nullable=False)
    description = Column(UnicodeText, nullable=False)
    assigned_role = Column(Unicode(50), nullable=False)
    status = Column(Unicode(50), nullable=False, default='pending')
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())

    workflow = relationship("Workflow", back_populates="planner_steps")
    execution_logs = relationship("ExecutionLog",back_populates="planner_step")

class ExecutionLog(Base):
    __tablename__ = 'execution_logs'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    workflow_id = Column(UNIQUEIDENTIFIER, ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False)
    step_id = Column(UNIQUEIDENTIFIER, ForeignKey("planner_steps.id", ondelete="NO ACTION"), nullable=True)
    agent_name = Column(Unicode(50), nullable=False)
    tool_name = Column(Unicode(100), nullable=False)
    input_payload = Column(UnicodeText, nullable=True)
    output_payload = Column(UnicodeText, nullable=True)
    latency_ms = Column(Integer, nullable=True)
    approx_cost = Column(Float, nullable=True)
    success = Column(Boolean, nullable=False, default=True)
    timestamp = Column(DateTime, nullable=False, server_default=func.sysdatetime())

    workflow = relationship("Workflow", back_populates="execution_logs")
    planner_step = relationship("PlannerStep", back_populates="execution_logs")

class UserApproval(Base):
    __tablename__ = 'user_approvals'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    workflow_id = Column(UNIQUEIDENTIFIER, ForeignKey('workflows.id', ondelete="CASCADE"), nullable=False)
    action_type = Column(Unicode(100), nullable=False)
    action_payload = Column(UnicodeText, nullable=False)
    status = Column(Unicode(100), nullable=False, default='pending_approval')
    decided_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())

    workflow = relationship("Workflow", back_populates="user_approvals")

class CalendarEvent(Base):
    __tablename__ = 'calendar_events'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    user_id = Column(UNIQUEIDENTIFIER, ForeignKey('users.id', ondelete="CASCADE"), nullable=False)
    workflow_id = Column(UNIQUEIDENTIFIER, ForeignKey('workflows.id', ondelete="SET NULL"), nullable=True)
    title = Column(Unicode(200), nullable=False)
    event_date = Column(Unicode(10), nullable=False)  # Format DD-MM-YYYY
    event_time = Column(Unicode(20), nullable=False)  # Format HH:MM sau All Day
    event_end_time = Column(Unicode(5), nullable=True)
    google_event_id = Column(Unicode(1024), nullable=True)  # ID-ul evenimentului sincronizat în Google Calendar
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())

    user = relationship("User", backref="calendar_events")
    workflow = relationship("Workflow", backref="calendar_events")

class UserMemory(Base):
    __tablename__ = 'user_memories'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    user_id = Column(UNIQUEIDENTIFIER, ForeignKey('users.id', ondelete="CASCADE"), nullable=False)
    memory_type = Column(Unicode(50), nullable=False)
    key = Column("KEY", Unicode(100), nullable=False)
    value = Column(UnicodeText, nullable=False)
    is_deleted = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())
    expires_at = Column(DateTime, nullable=True)  # NULL = nu expiră (memoria pe termen lung)

    user = relationship("User", back_populates="memories")


class GoogleCalendarCredential(Base):
    """Refresh token-ul OAuth cu care backend-ul scrie în Google Calendar-ul utilizatorului."""
    __tablename__ = 'google_calendar_credentials'

    user_id = Column(UNIQUEIDENTIFIER, ForeignKey('users.id', ondelete="CASCADE"), primary_key=True)
    google_email = Column(Unicode(200), nullable=True)
    refresh_token = Column(Unicode(2048), nullable=False)
    calendar_id = Column(Unicode(200), nullable=False, default='primary')
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())

    user = relationship("User")


# ---------- Asistent Email (agentul Hermes) ----------

class EmailAccount(Base):
    """Contul Gmail conectat (un singur cont per utilizator)."""
    __tablename__ = 'email_accounts'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    user_id = Column(UNIQUEIDENTIFIER, ForeignKey('users.id', ondelete="CASCADE"), nullable=False, unique=True)
    provider = Column(Unicode(20), nullable=False, default='gmail')
    email_address = Column(Unicode(200), nullable=False)
    display_name = Column(Unicode(200), nullable=True)
    refresh_token = Column(Unicode(2048), nullable=False)
    signature = Column(UnicodeText, nullable=True)
    sync_since = Column(DateTime, nullable=True)  # emailurile mai vechi nu sunt sincronizate / analizate
    last_synced_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())

    user = relationship("User")


class Email(Base):
    __tablename__ = 'emails'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    user_id = Column(UNIQUEIDENTIFIER, ForeignKey('users.id', ondelete="CASCADE"), nullable=False)
    account_id = Column(UNIQUEIDENTIFIER, ForeignKey('email_accounts.id', ondelete="NO ACTION"), nullable=False)
    workflow_id = Column(UNIQUEIDENTIFIER, ForeignKey('workflows.id', ondelete="NO ACTION"), nullable=True)
    provider_message_id = Column(Unicode(200), nullable=False)
    thread_id = Column(Unicode(200), nullable=True)
    rfc_message_id = Column(Unicode(998), nullable=True)
    references_header = Column(UnicodeText, nullable=True)
    from_name = Column(Unicode(200), nullable=True)
    from_email = Column(Unicode(320), nullable=False)
    reply_to = Column(Unicode(320), nullable=True)
    to_recipients = Column(UnicodeText, nullable=True)  # JSON
    cc_recipients = Column(UnicodeText, nullable=True)  # JSON
    subject = Column(Unicode(998), nullable=True)
    snippet = Column(Unicode(500), nullable=True)
    body_text = Column(UnicodeText, nullable=True)
    body_html = Column(UnicodeText, nullable=True)
    received_at = Column(DateTime, nullable=False)
    is_read = Column(Boolean, nullable=False, default=False)
    is_starred = Column(Boolean, nullable=False, default=False)
    has_attachments = Column(Boolean, nullable=False, default=False)
    priority = Column(Unicode(20), nullable=False, default='normal')
    category = Column(Unicode(50), nullable=True)
    status = Column(Unicode(20), nullable=False, default='new')
    ai_summary = Column(UnicodeText, nullable=True)
    importance_reason = Column(Unicode(500), nullable=True)
    reply_deadline = Column(Unicode(10), nullable=True)
    analyzed_at = Column(DateTime, nullable=True)
    analysis_error = Column(Unicode(500), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())

    account = relationship("EmailAccount")
    attachments = relationship("EmailAttachment", back_populates="email", cascade="all, delete-orphan")
    reply_suggestions = relationship("EmailReplySuggestion", back_populates="email", cascade="all, delete-orphan",
                                     order_by="EmailReplySuggestion.created_at")
    suggested_actions = relationship("EmailSuggestedAction", back_populates="email", cascade="all, delete-orphan",
                                     order_by="EmailSuggestedAction.created_at")
    outgoing = relationship("EmailOutgoing", back_populates="email", order_by="EmailOutgoing.created_at")


class EmailAttachment(Base):
    """Atașament primit – păstrăm doar metadatele; conținutul se descarcă la cerere din Gmail."""
    __tablename__ = 'email_attachments'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    email_id = Column(UNIQUEIDENTIFIER, ForeignKey('emails.id', ondelete="CASCADE"), nullable=False)
    provider_attachment_id = Column(Unicode(1024), nullable=False)
    filename = Column(Unicode(500), nullable=False)
    mime_type = Column(Unicode(200), nullable=True)
    size_bytes = Column(Integer, nullable=True)

    email = relationship("Email", back_populates="attachments")


class EmailReplySuggestion(Base):
    __tablename__ = 'email_reply_suggestions'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    email_id = Column(UNIQUEIDENTIFIER, ForeignKey('emails.id', ondelete="CASCADE"), nullable=False)
    tone = Column(Unicode(50), nullable=False)
    body = Column(UnicodeText, nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())

    email = relationship("Email", back_populates="reply_suggestions")


class EmailSuggestedAction(Base):
    __tablename__ = 'email_suggested_actions'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    email_id = Column(UNIQUEIDENTIFIER, ForeignKey('emails.id', ondelete="CASCADE"), nullable=False)
    action_type = Column(Unicode(20), nullable=False)  # calendar | task | reminder
    label = Column(Unicode(300), nullable=False)
    payload = Column(UnicodeText, nullable=True)  # JSON
    status = Column(Unicode(20), nullable=False, default='suggested')
    result = Column(UnicodeText, nullable=True)  # JSON
    decided_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())

    email = relationship("Email", back_populates="suggested_actions")


class EmailOutgoing(Base):
    """Un răspuns / forward scris de utilizator (draft, trimis sau eșuat)."""
    __tablename__ = 'email_outgoing'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    user_id = Column(UNIQUEIDENTIFIER, ForeignKey('users.id', ondelete="CASCADE"), nullable=False)
    email_id = Column(UNIQUEIDENTIFIER, ForeignKey('emails.id', ondelete="NO ACTION"), nullable=True)
    mode = Column(Unicode(20), nullable=False, default='reply')  # reply | reply_all | forward | new
    to_recipients = Column(UnicodeText, nullable=False)  # JSON listă de adrese
    cc_recipients = Column(UnicodeText, nullable=True)
    bcc_recipients = Column(UnicodeText, nullable=True)
    subject = Column(Unicode(998), nullable=False)
    body = Column(UnicodeText, nullable=False)
    include_original_attachments = Column(Boolean, nullable=False, default=False)
    suggestion_id = Column(UNIQUEIDENTIFIER, nullable=True)
    status = Column(Unicode(20), nullable=False, default='draft')  # draft | sent | failed
    provider_message_id = Column(Unicode(200), nullable=True)
    error = Column(Unicode(1000), nullable=True)
    sent_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())

    email = relationship("Email", back_populates="outgoing")
    attachments = relationship("EmailOutgoingAttachment", back_populates="outgoing", cascade="all, delete-orphan")


class EmailOutgoingAttachment(Base):
    __tablename__ = 'email_outgoing_attachments'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    outgoing_id = Column(UNIQUEIDENTIFIER, ForeignKey('email_outgoing.id', ondelete="CASCADE"), nullable=False)
    filename = Column(Unicode(500), nullable=False)
    mime_type = Column(Unicode(200), nullable=False)
    size_bytes = Column(Integer, nullable=False)
    content = Column(LargeBinary, nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())

    outgoing = relationship("EmailOutgoing", back_populates="attachments")


# ---------- Get My Project Done (agentul Maestro) ----------

class ProjectPlan(Base):
    """Un proiect cu termen limită. Maestro propune un plan de sesiuni de lucru (draft), utilizatorul
    discută cu agentul până îi convine, iar sesiunile ajung în calendar abia după aprobare."""
    __tablename__ = 'project_plans'

    id = Column(UNIQUEIDENTIFIER, primary_key=True, default=uuid.uuid4)
    user_id = Column(UNIQUEIDENTIFIER, ForeignKey('users.id', ondelete="CASCADE"), nullable=False)
    workflow_id = Column(UNIQUEIDENTIFIER, ForeignKey('workflows.id', ondelete="NO ACTION"), nullable=False)
    title = Column(Unicode(200), nullable=False)
    description = Column(UnicodeText, nullable=False)
    deadline = Column(Unicode(10), nullable=False)  # DD-MM-YYYY
    preferences = Column(UnicodeText, nullable=True)  # JSON: estimated_hours, session_minutes, window_start/end
    plan = Column("plan_json", UnicodeText, nullable=True)  # JSON: planul curent propus de agent
    messages = Column(UnicodeText, nullable=True)  # JSON: conversația cu agentul
    status = Column(Unicode(20), nullable=False, default='draft')  # draft | approved
    approved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.sysdatetime())
    updated_at = Column(DateTime, nullable=False, server_default=func.sysdatetime(), onupdate=func.sysdatetime())

    workflow = relationship("Workflow")
