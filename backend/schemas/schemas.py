from datetime import datetime
from typing import List, Optional
from uuid import UUID
from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator


class UserBase(BaseModel):
    name: str = Field(..., max_length=100)
    surname: str = Field(..., max_length=100)
    email: str = Field(..., max_length=100)
    phone_number: str = Field(..., max_length=100)


class UserCreate(UserBase):
    password: str = Field(..., min_length=6, max_length=100)


class UserResponse(UserBase):
    id: UUID
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class WorkflowCreate(BaseModel):
    raw_request: str


class WorkflowResponse(BaseModel):
    id: UUID
    user_id: UUID
    raw_request: str
    status: str
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class PlannerStepResponse(BaseModel):
    id: UUID
    workflow_id: UUID
    step_number: int
    description: str
    assigned_role: str
    status: str
    created_at: datetime

    class Config:
        from_attributes = True


class ExecutionLogResponse(BaseModel):
    id: UUID
    step_id: Optional[UUID]
    agent_name: str
    tool_name: str
    input_payload: Optional[str] = None
    output_payload: Optional[str] = None
    latency_ms: Optional[int] = None
    approx_cost: Optional[float] = None
    success: bool
    timestamp: datetime

    class Config:
        from_attributes = True


class UserApprovalCreate(BaseModel):
    action_type: str
    action_payload: str


class UserApprovalUpdate(BaseModel):
    status: str


class UserApprovalResponse(BaseModel):
    id: UUID
    workflow_id: UUID
    action_type: str
    action_payload: str
    status: str
    decided_at: Optional[datetime] = None
    created_at: datetime

    class Config:
        from_attributes = True


class UserMemoryCreate(BaseModel):
    memory_type: str
    key: str = Field(..., alias="KEY")
    value: str
    # Doar pentru short_term: după câte zile expiră (implicit SHORT_TERM_MEMORY_DAYS).
    expires_in_days: Optional[int] = Field(default=None, ge=1, le=365)

    class Config:
        populate_by_name = True


class UserMemoryResponse(BaseModel):
    id: UUID
    user_id: UUID
    memory_type: str
    key: str = Field(..., serialization_alias="KEY")
    value: str
    is_deleted: bool
    created_at: datetime
    updated_at: datetime
    expires_at: Optional[datetime] = None

    class Config:
        from_attributes = True
        populate_by_name = True


class EmailRequest(BaseModel):
    email: EmailStr


class VerifyCodeRequest(BaseModel):
    email: EmailStr
    code: str


class CalendarEventBase(BaseModel):
    title: str = Field(..., max_length=200)
    date: str = Field(..., max_length=10)  # Format: DD-MM-YYYY (ex: 15-11-2026)
    time: str = Field(..., max_length=20)  # Format: HH:MM sau "All Day"

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        title = value.strip()
        if not title:
            raise ValueError("Titlul evenimentului nu poate fi gol.")
        return title

    @field_validator("date")
    @classmethod
    def validate_date(cls, value: str) -> str:
        try:
            datetime.strptime(value, "%d-%m-%Y")
        except ValueError as error:
            raise ValueError("Data trebuie să fie validă și în formatul DD-MM-YYYY.") from error
        return value

    @field_validator("time")
    @classmethod
    def validate_time(cls, value: str) -> str:
        if value == "All Day":
            return value
        try:
            datetime.strptime(value, "%H:%M")
        except ValueError as error:
            raise ValueError("Ora trebuie să fie în formatul HH:MM sau «All Day».") from error
        return value


class CalendarEventCreate(CalendarEventBase):
    end_time: str = Field(..., max_length=5)
    workflow_id: Optional[UUID] = None

    @field_validator("time")
    @classmethod
    def validate_start_time(cls, value: str) -> str:
        if value == "All Day":
            raise ValueError("Ora de început este obligatorie pentru evenimentele noi.")
        if datetime.strptime(value, "%H:%M").strftime("%H:%M") != value:
            raise ValueError("Ora de început trebuie să fie în formatul HH:MM.")
        return value

    @field_validator("end_time")
    @classmethod
    def validate_end_time(cls, value: str) -> str:
        try:
            parsed_time = datetime.strptime(value, "%H:%M")
        except ValueError as error:
            raise ValueError("Ora de terminare trebuie să fie în formatul HH:MM.") from error
        if parsed_time.strftime("%H:%M") != value:
            raise ValueError("Ora de terminare trebuie să fie în formatul HH:MM.")
        return value

    @model_validator(mode="after")
    def validate_time_range(self) -> "CalendarEventCreate":
        if datetime.strptime(self.end_time, "%H:%M") <= datetime.strptime(self.time, "%H:%M"):
            raise ValueError("Ora de terminare trebuie să fie după ora de început.")
        return self


class CalendarEventResponse(CalendarEventBase):
    id: UUID                                # Corectat la UUID conform bazei de date SQL Server
    user_id: UUID
    workflow_id: Optional[UUID] = None

    date: str = Field(validation_alias="event_date")
    time: str = Field(validation_alias="event_time")
    end_time: Optional[str] = Field(default=None, validation_alias="event_end_time")
    google_event_id: Optional[str] = None  # setat dacă evenimentul a ajuns și în Google Calendar

    class Config:
        from_attributes = True

# ---------- Asistent Email ----------

EMAIL_STATUSES = {"new", "needs_reply", "no_reply_needed", "replied", "ignored", "archived"}
EMAIL_PRIORITIES = {"urgent", "high", "normal", "low"}


class EmailConnectRequest(BaseModel):
    code: str


class EmailAccountUpdate(BaseModel):
    signature: Optional[str] = Field(default=None, max_length=2000)


class EmailUpdate(BaseModel):
    """Corecții manuale ale utilizatorului (folosite și ca semnal de evaluare a triajului)."""
    status: Optional[str] = None
    priority: Optional[str] = None
    category: Optional[str] = Field(default=None, max_length=50)
    is_read: Optional[bool] = None
    is_starred: Optional[bool] = None

    @field_validator("status")
    @classmethod
    def check_status(cls, value):
        if value is not None and value not in EMAIL_STATUSES:
            raise ValueError(f"Status invalid. Valori permise: {', '.join(sorted(EMAIL_STATUSES))}.")
        return value

    @field_validator("priority")
    @classmethod
    def check_priority(cls, value):
        if value is not None and value not in EMAIL_PRIORITIES:
            raise ValueError(f"Prioritate invalidă. Valori permise: {', '.join(sorted(EMAIL_PRIORITIES))}.")
        return value


class GenerateReplyRequest(BaseModel):
    tone: str = Field(default="Formal", max_length=50)
    instructions: str = Field(default="", max_length=2000)  # ex. „spune că ajung la 12, nu la 10”
    mode: str = Field(default="reply", pattern="^(reply|reply_all|forward)$")


class AttachmentUpload(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    mime_type: str = Field(default="application/octet-stream", max_length=200)
    content_base64: str


class ComposeRequest(BaseModel):
    """Răspuns / reply all / forward. Același corp e folosit și pentru salvarea ca draft."""
    mode: str = Field(default="reply", pattern="^(reply|reply_all|forward)$")
    to: List[EmailStr] = Field(default_factory=list)
    cc: List[EmailStr] = Field(default_factory=list)
    bcc: List[EmailStr] = Field(default_factory=list)
    subject: Optional[str] = Field(default=None, max_length=998)  # implicit „Re: …” / „Fwd: …”
    body: str = Field(default="", max_length=100_000)
    quote_original: bool = True                 # citează emailul original sub răspuns
    include_original_attachments: bool = False  # la forward: retrimite atașamentele primite
    attachments: List[AttachmentUpload] = Field(default_factory=list)
    keep_attachment_ids: List[UUID] = Field(default_factory=list)  # atașamente deja salvate pe draft
    suggestion_id: Optional[UUID] = None
    draft_id: Optional[UUID] = None

    @model_validator(mode="after")
    def check_recipients(self) -> "ComposeRequest":
        if len(self.to) + len(self.cc) + len(self.bcc) > 50:
            raise ValueError("Maximum 50 de destinatari.")
        return self


class EmailActionExecuteRequest(BaseModel):
    """Utilizatorul poate ajusta propunerea agentului înainte de confirmare."""
    title: Optional[str] = Field(default=None, max_length=200)
    date: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
