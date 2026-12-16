"""Rutele Asistentului de Email (agentul Hermes) – toate protejate cu JWT.

  Cont Gmail     GET/PATCH/DELETE /api/emails/account, POST /api/emails/account/connect
  Sincronizare   POST /api/emails/sync                    (aduce mesaje noi + triaj AI)
  Emailuri       GET  /api/emails, /api/emails/stats, /api/emails/{id}
                 PATCH /api/emails/{id}                    (status, prioritate, citit, stea)
                 POST /api/emails/{id}/analyze             (re-analiză)
  Răspunsuri     POST /api/emails/{id}/replies/generate    (ton + instrucțiuni)
                 POST /api/emails/{id}/drafts, DELETE /api/emails/drafts/{draft_id}
                 POST /api/emails/{id}/send                (reply / reply all / forward, CC, BCC, atașamente)
  Atașamente     GET  /api/emails/{id}/attachments/{att_id}
                 GET  /api/emails/drafts/{draft_id}/attachments/{att_id}
  Acțiuni        POST /api/emails/{id}/actions/{action_id}/execute | dismiss

Human-in-the-Loop: agentul doar propune. Emailul pleacă numai la POST /send (apăsarea
butonului „Trimite”), iar evenimentele intră în calendar numai la /execute.
"""
import base64
import binascii
import json
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from agents import calendar_tools
from agents.email_agent import EmailAgent, EmailAgentError
from agents.names import APPROVAL_GATE, EMAIL_AGENT, EMAIL_WORKFLOW_PREFIX
from config import settings
from database import SessionLocal, get_db
from models import (Email, EmailAccount, EmailAttachment, EmailOutgoing, EmailOutgoingAttachment,
                    EmailReplySuggestion, EmailSuggestedAction, ExecutionLog, User, Workflow, CalendarEvent)
from routes.calendar_routes import get_current_user
from schemas.schemas import (ComposeRequest, EmailAccountUpdate, EmailActionExecuteRequest,
                             EmailConnectRequest, EmailUpdate, GenerateReplyRequest)
from services import gmail, google_calendar

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/emails", tags=["Email Assistant"])

OPEN_STATUSES = ("new", "needs_reply", "no_reply_needed")  # statusuri pe care re-analiza le poate schimba


# ---------- helpers ----------

def _sync_since(account: Optional[EmailAccount]) -> datetime:
    """Momentul de la care aplicația ia în considerare emailurile (conectare - backfill)."""
    if account is None:
        return datetime.now()
    if account.sync_since is None:  # conturi conectate înainte de introducerea coloanei
        account.sync_since = account.created_at - timedelta(days=settings.EMAIL_INITIAL_BACKFILL_DAYS)
    return account.sync_since


def _visible_emails(db: Session, user: User):
    """Emailurile afișate: ale utilizatorului, primite după sync_since."""
    return db.query(Email).filter(Email.user_id == user.id,
                                  Email.received_at >= _sync_since(gmail.get_account(db, user.id)))


def _require_account(db: Session, user: User) -> EmailAccount:
    account = gmail.get_account(db, user.id)
    if account is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Contul Gmail nu este conectat.")
    return account


def _get_email(db: Session, user: User, email_id: UUID) -> Email:
    email = db.query(Email).filter(Email.id == email_id, Email.user_id == user.id).first()
    if email is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Emailul nu a fost găsit.")
    return email


def _gmail_service(account: EmailAccount):
    try:
        return gmail.service_for(account)
    except gmail.GmailError as err:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(err))


def _new_workflow(db: Session, user: User, description: str) -> Workflow:
    """Workflow tehnic pentru execution_logs (prefixul îl ascunde din lista de chat-uri)."""
    workflow = Workflow(user_id=user.id, raw_request=f"{EMAIL_WORKFLOW_PREFIX} {description}", status="running")
    db.add(workflow)
    db.flush()
    return workflow


def _email_workflow(db: Session, user: User, email: Email) -> UUID:
    if email.workflow_id is None:
        email.workflow_id = _new_workflow(db, user, f"Email: {(email.subject or '')[:150]}").id
    return email.workflow_id


def _agent(db: Session, user: User, account: Optional[EmailAccount], workflow_id: UUID) -> EmailAgent:
    return EmailAgent(db, user.id, f"{user.name} {user.surname}".strip(), workflow_id,
                      signature=account.signature if account else None)


def _loads(raw: Optional[str], default: Any) -> Any:
    try:
        return json.loads(raw) if raw else default
    except ValueError:
        return default


def _iso(value: Optional[datetime]) -> Optional[str]:
    return value.isoformat() if value else None


def _addr_list(raw: Optional[str]) -> List[Dict[str, str]]:
    return _loads(raw, [])


def _dedupe(addresses: List[str], exclude: List[str]) -> List[str]:
    seen = {e.lower() for e in exclude}
    out = []
    for a in addresses:
        if a and a.lower() not in seen:
            seen.add(a.lower())
            out.append(a)
    return out


def _reply_defaults(email: Email, my_address: str) -> Dict[str, Any]:
    """Destinatarii pre-completați în UI pentru fiecare mod de răspuns."""
    sender = email.reply_to or email.from_email
    to_all = [sender] + [a["email"] for a in _addr_list(email.to_recipients)]
    cc_all = [a["email"] for a in _addr_list(email.cc_recipients)]
    reply_all_to = _dedupe(to_all, [my_address])
    return {
        "reply": {"to": [sender], "cc": [], "subject": gmail.reply_subject(email.subject)},
        "reply_all": {"to": reply_all_to, "cc": _dedupe(cc_all, [my_address] + reply_all_to),
                      "subject": gmail.reply_subject(email.subject)},
        "forward": {"to": [], "cc": [], "subject": gmail.reply_subject(email.subject, forward=True)},
    }


def _serialize_list_item(email: Email) -> Dict[str, Any]:
    return {
        "id": str(email.id),
        "from": {"name": email.from_name or email.from_email, "email": email.from_email},
        "subject": email.subject or "(fără subiect)",
        "snippet": email.snippet,
        "received_at": _iso(email.received_at),
        "is_read": email.is_read,
        "is_starred": email.is_starred,
        "has_attachments": email.has_attachments,
        "priority": email.priority,
        "category": email.category,
        "status": email.status,
        "ai_summary": email.ai_summary,
        "importance_reason": email.importance_reason,
        "reply_deadline": email.reply_deadline,
        "analyzed": email.analyzed_at is not None,
        "suggested_replies_count": len(email.reply_suggestions),
    }


def _serialize_outgoing(o: EmailOutgoing) -> Dict[str, Any]:
    return {
        "id": str(o.id),
        "mode": o.mode,
        "to": _loads(o.to_recipients, []),
        "cc": _loads(o.cc_recipients, []),
        "bcc": _loads(o.bcc_recipients, []),
        "subject": o.subject,
        "body": o.body,
        "status": o.status,
        "error": o.error,
        "include_original_attachments": o.include_original_attachments,
        "attachments": [{"id": str(a.id), "filename": a.filename, "mime_type": a.mime_type,
                         "size_bytes": a.size_bytes} for a in o.attachments],
        "sent_at": _iso(o.sent_at),
        "updated_at": _iso(o.updated_at),
    }


def _serialize_detail(email: Email, account: Optional[EmailAccount]) -> Dict[str, Any]:
    return {
        **_serialize_list_item(email),
        "to": _addr_list(email.to_recipients),
        "cc": _addr_list(email.cc_recipients),
        "reply_to": email.reply_to,
        "body": email.body_text,
        "has_html": bool(email.body_html),
        "analysis_error": email.analysis_error,
        "attachments": [{"id": str(a.id), "filename": a.filename, "mime_type": a.mime_type,
                         "size_bytes": a.size_bytes} for a in email.attachments],
        "suggested_replies": [{"id": str(r.id), "tone": r.tone, "text": r.body} for r in email.reply_suggestions],
        "suggested_actions": [{
            "id": str(a.id), "type": a.action_type, "label": a.label, "status": a.status,
            "payload": _loads(a.payload, {}), "result": _loads(a.result, None),
        } for a in email.suggested_actions],
        "drafts": [_serialize_outgoing(o) for o in email.outgoing if o.status == "draft"],
        "sent": [_serialize_outgoing(o) for o in email.outgoing if o.status in ("sent", "failed")],
        "reply_defaults": _reply_defaults(email, account.email_address if account else ""),
    }


def _account_status(db: Session, user: User) -> Dict[str, Any]:
    account = gmail.get_account(db, user.id)
    return {
        "configured": gmail.is_configured(),
        "connected": account is not None,
        "email_address": account.email_address if account else None,
        "signature": account.signature if account else None,
        "last_synced_at": _iso(account.last_synced_at) if account else None,
        "sync_since": _iso(_sync_since(account)) if account else None,
    }


# ---------- analiza AI ----------

def _apply_analysis(db: Session, email: Email, analysis: Dict[str, Any]) -> None:
    email.priority = analysis["priority"]
    email.category = analysis["category"]
    email.ai_summary = analysis["summary"]
    email.importance_reason = analysis["importance_reason"]
    email.reply_deadline = analysis["reply_deadline"] or None
    email.analyzed_at = datetime.now()
    email.analysis_error = None
    if email.status in OPEN_STATUSES:  # nu suprascriem deciziile utilizatorului (replied/ignored/archived)
        email.status = "needs_reply" if analysis["needs_reply"] else "no_reply_needed"

    # Sugestiile vechi se înlocuiesc; acțiunile deja executate/respinse rămân în istoric.
    for r in list(email.reply_suggestions):
        db.delete(r)
    for a in list(email.suggested_actions):
        if a.status == "suggested":
            db.delete(a)
    db.flush()
    for r in analysis["suggested_replies"]:
        db.add(EmailReplySuggestion(email_id=email.id, tone=r["tone"][:50], body=r["body"]))
    for a in analysis["suggested_actions"]:
        payload = {k: a[k] for k in ("title", "date", "start_time", "end_time") if a.get(k)}
        db.add(EmailSuggestedAction(email_id=email.id, action_type=a["type"], label=a["label"][:300],
                                    payload=json.dumps(payload, ensure_ascii=False)))
    db.flush()
    db.refresh(email)


def _analyze(db: Session, agent: EmailAgent, email: Email) -> bool:
    try:
        analysis = agent.analyze(email)
    except EmailAgentError as err:
        email.analysis_error = str(err)[:500]
        return False
    _apply_analysis(db, email, analysis)
    return True


def _analyze_in_new_session(email_id: UUID, user_id: UUID, workflow_id: UUID) -> Tuple[bool, float]:
    """Analiza unui email într-un fir separat: fiecare fir are propria sesiune de bază de date."""
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.id == user_id).first()
        email = db.query(Email).filter(Email.id == email_id).first()
        if user is None or email is None:
            return False, 0.0
        agent = _agent(db, user, gmail.get_account(db, user_id), workflow_id)
        ok = _analyze(db, agent, email)
        db.commit()
        return ok, agent.stats.cost_usd
    except Exception:  # o eroare într-un fir nu trebuie să oprească restul sincronizării
        logger.exception("Analiza emailului %s a eșuat", email_id)
        db.rollback()
        return False, 0.0
    finally:
        db.close()


# ---------- cont Gmail ----------

@router.get("/account")
def get_account_status(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return _account_status(db, current_user)


@router.post("/account/connect")
def connect_account(payload: EmailConnectRequest, db: Session = Depends(get_db),
                    current_user: User = Depends(get_current_user)):
    try:
        gmail.connect(db, current_user.id, payload.code)
    except gmail.GmailError as err:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(err))
    return _account_status(db, current_user)


@router.patch("/account")
def update_account(payload: EmailAccountUpdate, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_user)):
    account = _require_account(db, current_user)
    account.signature = (payload.signature or "").strip() or None
    db.commit()
    return _account_status(db, current_user)


@router.delete("/account")
def disconnect_account(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Revocă accesul și șterge emailurile sincronizate (din aplicație, NU din Gmail)."""
    gmail.disconnect(db, current_user.id)
    return _account_status(db, current_user)


# ---------- sincronizare ----------
#
# Sincronizarea rulează din două locuri: manual (POST /sync, butonul ↻) și automat, la fiecare
# EMAIL_AUTO_SYNC_MINUTES minute (job APScheduler pornit în main.py). Un lock per cont împiedică
# două sincronizări simultane ale aceluiași inbox (ar insera de două ori același mesaj).

AUTO_RETRY_FAILED_MINUTES = 30
_sync_locks: Dict[UUID, threading.Lock] = {}
_sync_locks_guard = threading.Lock()


def _account_lock(account_id: UUID) -> threading.Lock:
    with _sync_locks_guard:
        return _sync_locks.setdefault(account_id, threading.Lock())


def _sync_account(db: Session, user: User, account: EmailAccount, analyze: bool = True,
                  retry_failed: bool = True) -> Dict[str, Any]:
    """Aduce mesajele noi din Gmail și le analizează. Aruncă gmail.GmailError dacă Gmail e indisponibil.
    retry_failed=False (sincronizarea automată) reîncearcă analizele eșuate doar o dată la
    AUTO_RETRY_FAILED_MINUTES – altfel, fără credite Claude, jobul ar reîncerca la fiecare 2 minute.
    Butonul ↻ (retry_failed=True) le reîncearcă imediat."""
    service = gmail.service_for(account)

    # Incremental: cerem doar mesajele primite după cel mai recent email salvat (cu o zi marjă),
    # dar niciodată mai vechi decât momentul conectării (sync_since).
    since = _sync_since(account)
    latest = db.query(func.max(Email.received_at)).filter(Email.account_id == account.id,
                                                         Email.received_at >= since).scalar()
    after = max(since, latest - timedelta(days=1)) if latest else since
    ids = gmail.list_message_ids(service, f"{settings.EMAIL_SYNC_QUERY} after:{int(after.timestamp())}",
                                 settings.EMAIL_SYNC_MAX_MESSAGES)

    known = {
        row[0] for row in db.query(Email.provider_message_id)
        .filter(Email.account_id == account.id, Email.provider_message_id.in_(ids or [""])).all()
    }
    fetched, fetch_failed = 0, 0
    for message_id in ids:
        if message_id in known:
            continue
        try:
            data = gmail.fetch_message(service, message_id)
        except gmail.GmailError:
            fetch_failed += 1
            continue
        if data["from_email"].lower() == account.email_address.lower() or data["received_at"] < since:
            continue  # mesajele trimise chiar de utilizator / mai vechi de conectare nu au nevoie de triaj
        email = Email(
            user_id=user.id, account_id=account.id,
            provider_message_id=data["provider_message_id"], thread_id=data["thread_id"],
            rfc_message_id=data["rfc_message_id"], references_header=data["references_header"],
            from_name=data["from_name"], from_email=data["from_email"], reply_to=data["reply_to"],
            to_recipients=json.dumps(data["to"], ensure_ascii=False),
            cc_recipients=json.dumps(data["cc"], ensure_ascii=False),
            subject=data["subject"], snippet=data["snippet"], body_text=data["body_text"],
            body_html=data["body_html"], received_at=data["received_at"], is_read=data["is_read"],
            is_starred=data["is_starred"], has_attachments=bool(data["attachments"]),
        )
        db.add(email)
        db.flush()
        for att in data["attachments"]:
            db.add(EmailAttachment(email_id=email.id, provider_attachment_id=att["attachment_id"],
                                   filename=att["filename"][:500], mime_type=att["mime_type"],
                                   size_bytes=att["size_bytes"]))
        fetched += 1
    account.last_synced_at = datetime.now()
    db.commit()

    analyzed = analysis_failed = 0
    cost = 0.0
    pending_ids: List[UUID] = []
    if analyze:
        pending_query = db.query(Email.id).filter(Email.user_id == user.id, Email.analyzed_at.is_(None),
                                                  Email.received_at >= since)
        if not retry_failed:
            # Analizele eșuate (ex. fără credite Claude) se reîncearcă automat doar o dată la 30 de minute.
            retry_before = datetime.now() - timedelta(minutes=AUTO_RETRY_FAILED_MINUTES)
            pending_query = pending_query.filter(or_(Email.analysis_error.is_(None), Email.updated_at < retry_before))
        pending_ids = [row[0] for row in pending_query.order_by(Email.received_at.desc()).all()]
        batch = pending_ids[:settings.EMAIL_ANALYZE_PER_SYNC]
        if batch:
            workflow = _new_workflow(db, user, f"Sincronizare inbox ({len(batch)} emailuri)")
            db.query(Email).filter(Email.id.in_(batch), Email.workflow_id.is_(None)) \
                .update({Email.workflow_id: workflow.id}, synchronize_session=False)
            # ID-urile se copiază înainte de commit: firele nu au voie să atingă sesiunea principală
            # (o conexiune pyodbc nu poate fi folosită din mai multe fire simultan).
            user_id, workflow_id = user.id, workflow.id
            db.commit()  # workflow-ul trebuie să existe înainte ca firele să scrie execution_logs
            workers = max(1, settings.EMAIL_ANALYZE_CONCURRENCY)
            with ThreadPoolExecutor(max_workers=workers) as pool:
                results = list(pool.map(lambda eid: _analyze_in_new_session(eid, user_id, workflow_id), batch))
            analyzed = sum(1 for ok, _ in results if ok)
            analysis_failed = len(results) - analyzed
            cost = sum(c for _, c in results)
            workflow.status = "completed" if not analysis_failed else "completed_with_errors"
            db.commit()

    return {
        "fetched": fetched,
        "fetch_failed": fetch_failed,
        "analyzed": analyzed,
        "analysis_failed": analysis_failed,
        "remaining_to_analyze": max(len(pending_ids) - analyzed - analysis_failed, 0),
        "approx_cost_usd": round(cost, 6),
    }


@router.post("/sync")
def sync_inbox(analyze: bool = True, db: Session = Depends(get_db),
               current_user: User = Depends(get_current_user)):
    account = _require_account(db, current_user)
    lock = _account_lock(account.id)
    with lock:  # dacă tocmai rulează sincronizarea automată, așteptăm să termine
        try:
            result = _sync_account(db, current_user, account, analyze=analyze, retry_failed=True)
        except gmail.GmailError as err:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(err))
    return {**_account_status(db, current_user), **result}


def auto_sync_all_accounts() -> None:
    """Jobul periodic: sincronizează toate conturile Gmail conectate (fiecare în propria sesiune)."""
    db = SessionLocal()
    try:
        account_ids = [row[0] for row in db.query(EmailAccount.id).all()]
    finally:
        db.close()

    for account_id in account_ids:
        lock = _account_lock(account_id)
        if not lock.acquire(blocking=False):
            continue  # utilizatorul sincronizează manual chiar acum
        db = SessionLocal()
        try:
            account = db.query(EmailAccount).filter(EmailAccount.id == account_id).first()
            user = db.query(User).filter(User.id == account.user_id).first() if account else None
            if account is None or user is None:
                continue
            result = _sync_account(db, user, account, analyze=True, retry_failed=False)
            if result["fetched"] or result["analyzed"]:
                logger.info("Sincronizare automată %s: %s", account.email_address, result)
        except gmail.GmailError as err:
            logger.warning("Sincronizarea automată a eșuat pentru contul %s: %s", account_id, err)
            db.rollback()
        except Exception:
            logger.exception("Eroare neașteptată la sincronizarea automată a contului %s", account_id)
            db.rollback()
        finally:
            db.close()
            lock.release()


# ---------- listare / detalii ----------

@router.get("")
def list_emails(
    filter: str = Query(default="ALL", description="needs_reply | urgent | important | done | unread | ALL"),
    q: Optional[str] = Query(default=None, max_length=200),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    visible = _visible_emails(db, current_user)
    query = visible.filter(Email.status != "archived")
    if filter == "needs_reply":
        query = query.filter(Email.status == "needs_reply")
    elif filter == "urgent":
        query = query.filter(Email.priority == "urgent")
    elif filter == "important":
        query = query.filter(Email.priority.in_(("urgent", "high")))
    elif filter == "done":
        query = query.filter(Email.status.in_(("replied", "ignored", "no_reply_needed")))
    elif filter == "unread":
        query = query.filter(Email.is_read == False)  # noqa: E712
    elif filter == "archived":
        query = visible.filter(Email.status == "archived")
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(or_(Email.subject.ilike(like), Email.from_name.ilike(like),
                                 Email.from_email.ilike(like), Email.body_text.ilike(like)))
    total = query.count()
    emails = query.order_by(Email.received_at.desc()).offset(offset).limit(limit).all()
    return {"total": total, "items": [_serialize_list_item(e) for e in emails]}


@router.get("/stats")
def email_stats(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    base = _visible_emails(db, current_user).filter(Email.status != "archived")
    drafts_ai = (
        db.query(func.count(EmailReplySuggestion.id))
        .join(Email, Email.id == EmailReplySuggestion.email_id)
        .filter(Email.user_id == current_user.id, Email.status == "needs_reply",
                Email.received_at >= _sync_since(gmail.get_account(db, current_user.id)))
        .scalar()
    )
    sent = (db.query(func.count(EmailOutgoing.id))
            .filter(EmailOutgoing.user_id == current_user.id, EmailOutgoing.status == "sent").scalar())
    return {
        "total": base.count(),
        "important": base.filter(Email.priority.in_(("urgent", "high"))).count(),
        "needs_reply": base.filter(Email.status == "needs_reply").count(),
        "unread": base.filter(Email.is_read == False).count(),  # noqa: E712
        "drafts_ai": drafts_ai or 0,
        "replied": base.filter(Email.status == "replied").count(),
        "sent": sent or 0,
    }


@router.get("/{email_id}")
def get_email(email_id: UUID, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    email = _get_email(db, current_user, email_id)
    return _serialize_detail(email, gmail.get_account(db, current_user.id))


@router.patch("/{email_id}")
def update_email(email_id: UUID, payload: EmailUpdate, db: Session = Depends(get_db),
                 current_user: User = Depends(get_current_user)):
    email = _get_email(db, current_user, email_id)
    account = gmail.get_account(db, current_user.id)
    changes = payload.model_dump(exclude_unset=True)

    # Modificările relevante se reflectă și în Gmail (best effort).
    label_add, label_remove = [], []
    if "is_read" in changes and changes["is_read"] != email.is_read:
        (label_remove if changes["is_read"] else label_add).append("UNREAD")
    if "is_starred" in changes and changes["is_starred"] != email.is_starred:
        (label_add if changes["is_starred"] else label_remove).append("STARRED")
    if changes.get("status") == "archived" and email.status != "archived":
        label_remove.append("INBOX")
    elif email.status == "archived" and changes.get("status") not in (None, "archived"):
        label_add.append("INBOX")

    for key, value in changes.items():
        if value is not None:
            setattr(email, key, value)
    if (label_add or label_remove) and account is not None:
        try:
            gmail.modify_labels(gmail.service_for(account), email.provider_message_id, label_add, label_remove)
        except gmail.GmailError as err:
            logger.warning("Gmail indisponibil la actualizarea etichetelor: %s", err)
    db.commit()
    db.refresh(email)
    return _serialize_detail(email, account)


@router.post("/{email_id}/analyze")
def reanalyze_email(email_id: UUID, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    email = _get_email(db, current_user, email_id)
    account = gmail.get_account(db, current_user.id)
    agent = _agent(db, current_user, account, _email_workflow(db, current_user, email))
    ok = _analyze(db, agent, email)
    db.commit()
    if not ok:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=email.analysis_error)
    db.refresh(email)
    return _serialize_detail(email, account)


# ---------- răspunsuri sugerate ----------

@router.post("/{email_id}/replies/generate")
def generate_reply(email_id: UUID, payload: GenerateReplyRequest, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_user)):
    """Generează un răspuns nou (ex. „Regenerează” pe un ton, sau cu instrucțiuni: „refuză politicos”)."""
    email = _get_email(db, current_user, email_id)
    account = gmail.get_account(db, current_user.id)
    agent = _agent(db, current_user, account, _email_workflow(db, current_user, email))
    try:
        text = agent.generate_reply(email, payload.tone, payload.instructions, payload.mode)
    except EmailAgentError as err:
        db.commit()  # păstrăm logul erorii
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(err))
    tone = payload.tone.strip() or "Formal"
    if payload.instructions.strip():
        tone = f"{tone} (personalizat)"[:50]
    suggestion = EmailReplySuggestion(email_id=email.id, tone=tone, body=text)
    db.add(suggestion)
    db.commit()
    db.refresh(suggestion)
    return {"id": str(suggestion.id), "tone": suggestion.tone, "text": suggestion.body,
            "approx_cost_usd": round(agent.stats.cost_usd, 6)}


# ---------- compunere: drafturi și trimitere ----------

def _decode_attachments(payload: ComposeRequest) -> List[Tuple[str, str, bytes]]:
    files = []
    for att in payload.attachments:
        data_part = att.content_base64.split(",", 1)[1] if att.content_base64.startswith("data:") else att.content_base64
        try:
            content = base64.b64decode(data_part, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Atașamentul „{att.filename}” nu este codificat corect (base64).")
        name = att.filename.replace("\\", "/").split("/")[-1].strip() or "fisier"
        files.append((name, att.mime_type or "application/octet-stream", content))
    return files


def _upsert_draft(db: Session, user: User, email: Email, payload: ComposeRequest) -> EmailOutgoing:
    """Creează / actualizează draftul cu conținutul primit (folosit atât de /drafts cât și de /send)."""
    if payload.draft_id:
        draft = db.query(EmailOutgoing).filter(
            EmailOutgoing.id == payload.draft_id, EmailOutgoing.user_id == user.id,
            EmailOutgoing.email_id == email.id, EmailOutgoing.status.in_(("draft", "failed")),
        ).first()
        if draft is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draftul nu a fost găsit.")
        keep = set(payload.keep_attachment_ids)
        for att in list(draft.attachments):
            if att.id not in keep:
                db.delete(att)
    else:
        draft = EmailOutgoing(user_id=user.id, email_id=email.id)
        db.add(draft)

    defaults = _reply_defaults(email, "")[payload.mode]
    draft.mode = payload.mode
    draft.to_recipients = json.dumps([str(a) for a in payload.to])
    draft.cc_recipients = json.dumps([str(a) for a in payload.cc])
    draft.bcc_recipients = json.dumps([str(a) for a in payload.bcc])
    draft.subject = (payload.subject or "").strip() or defaults["subject"]
    draft.body = payload.body
    draft.include_original_attachments = payload.include_original_attachments and payload.mode == "forward"
    draft.suggestion_id = payload.suggestion_id
    draft.status = "draft"
    draft.error = None
    db.flush()

    for name, mime_type, content in _decode_attachments(payload):
        db.add(EmailOutgoingAttachment(outgoing_id=draft.id, filename=name[:500], mime_type=mime_type,
                                       size_bytes=len(content), content=content))
    db.flush()
    db.refresh(draft)

    total = sum(a.size_bytes for a in draft.attachments)
    total += sum(a.size_bytes or 0 for a in email.attachments) if draft.include_original_attachments else 0
    if total > settings.EMAIL_MAX_ATTACHMENTS_MB * 1024 * 1024:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                            detail=f"Atașamentele depășesc limita de {settings.EMAIL_MAX_ATTACHMENTS_MB} MB.")
    return draft


def _quoted_body(email: Email, body: str, mode: str) -> str:
    original = (email.body_text or "").strip()
    sender = f"{email.from_name} <{email.from_email}>" if email.from_name else email.from_email
    date = email.received_at.strftime("%d-%m-%Y %H:%M")
    if mode == "forward":
        to = ", ".join(a["email"] for a in _addr_list(email.to_recipients))
        return (f"{body.rstrip()}\n\n---------- Mesaj redirecționat ----------\n"
                f"De la: {sender}\nData: {date}\nSubiect: {email.subject or ''}\nCătre: {to}\n\n{original}")
    quoted = "\n".join(f"> {line}" for line in original.splitlines())
    return f"{body.rstrip()}\n\nPe {date}, {sender} a scris:\n{quoted}"


@router.post("/{email_id}/drafts")
def save_draft(email_id: UUID, payload: ComposeRequest, db: Session = Depends(get_db),
               current_user: User = Depends(get_current_user)):
    email = _get_email(db, current_user, email_id)
    draft = _upsert_draft(db, current_user, email, payload)
    db.commit()
    db.refresh(draft)
    return _serialize_outgoing(draft)


@router.delete("/drafts/{draft_id}")
def delete_draft(draft_id: UUID, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    draft = db.query(EmailOutgoing).filter(EmailOutgoing.id == draft_id, EmailOutgoing.user_id == current_user.id,
                                           EmailOutgoing.status.in_(("draft", "failed"))).first()
    if draft is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draftul nu a fost găsit.")
    db.delete(draft)
    db.commit()
    return {"message": "Draftul a fost șters."}


@router.post("/{email_id}/send")
def send_email(email_id: UUID, payload: ComposeRequest, db: Session = Depends(get_db),
               current_user: User = Depends(get_current_user)):
    """Trimite răspunsul / forward-ul. Aceasta este confirmarea explicită a utilizatorului."""
    email = _get_email(db, current_user, email_id)
    account = _require_account(db, current_user)
    if not payload.to and not payload.cc and not payload.bcc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Adaugă cel puțin un destinatar.")
    if not payload.body.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mesajul este gol.")

    outgoing = _upsert_draft(db, current_user, email, payload)
    db.commit()  # draftul rămâne salvat chiar dacă trimiterea eșuează
    db.refresh(outgoing)

    workflow_id = _email_workflow(db, current_user, email)
    service = _gmail_service(account)
    files = [(a.filename, a.mime_type, a.content) for a in outgoing.attachments]
    try:
        if outgoing.include_original_attachments:
            for att in email.attachments:
                files.append((att.filename, att.mime_type or "application/octet-stream",
                              gmail.get_attachment_bytes(service, email.provider_message_id,
                                                         att.provider_attachment_id)))
        body = _quoted_body(email, outgoing.body, outgoing.mode) if (payload.quote_original or outgoing.mode == "forward") else outgoing.body
        is_reply = outgoing.mode in ("reply", "reply_all")
        mime = gmail.build_mime(
            sender=account.email_address,
            sender_name=f"{current_user.name} {current_user.surname}".strip(),
            to=_loads(outgoing.to_recipients, []), cc=_loads(outgoing.cc_recipients, []),
            bcc=_loads(outgoing.bcc_recipients, []), subject=outgoing.subject, body=body,
            attachments=files,
            in_reply_to=email.rfc_message_id if is_reply else None,
            references=email.references_header if is_reply else None,
        )
        sent = gmail.send_raw(service, mime, thread_id=email.thread_id if is_reply else None)
    except gmail.GmailError as err:
        outgoing.status, outgoing.error = "failed", str(err)[:1000]
        db.add(ExecutionLog(workflow_id=workflow_id, agent_name=APPROVAL_GATE, tool_name="send_email",
                            input_payload=json.dumps({"outgoing_id": str(outgoing.id), "mode": outgoing.mode}),
                            output_payload=json.dumps({"error": str(err)}, ensure_ascii=False), success=False))
        db.commit()
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(err))

    outgoing.status = "sent"
    outgoing.sent_at = datetime.now()
    outgoing.provider_message_id = sent.get("id")
    if outgoing.mode in ("reply", "reply_all"):
        email.status = "replied"
    email.is_read = True
    # Metrică utilă pentru evaluare: cât de mult a modificat utilizatorul sugestia AI.
    suggestion = (db.query(EmailReplySuggestion).filter(EmailReplySuggestion.id == outgoing.suggestion_id).first()
                  if outgoing.suggestion_id else None)
    db.add(ExecutionLog(
        workflow_id=workflow_id, agent_name=APPROVAL_GATE, tool_name="send_email",
        input_payload=json.dumps({
            "outgoing_id": str(outgoing.id), "mode": outgoing.mode,
            "recipients": {"to": len(_loads(outgoing.to_recipients, [])), "cc": len(_loads(outgoing.cc_recipients, [])),
                           "bcc": len(_loads(outgoing.bcc_recipients, []))},
            "attachments": len(files), "from_ai_suggestion": suggestion is not None,
            "ai_suggestion_unchanged": bool(suggestion and suggestion.body.strip() == outgoing.body.strip()),
        }),
        output_payload=json.dumps({"gmail_id": sent.get("id")}), success=True))
    workflow = db.query(Workflow).filter(Workflow.id == workflow_id).first()
    if workflow is not None:
        workflow.status = "completed"
    db.commit()
    gmail.modify_labels(service, email.provider_message_id, remove=["UNREAD"])
    db.refresh(outgoing)
    return {"success": True, "outgoing": _serialize_outgoing(outgoing),
            "email": _serialize_detail(email, account)}


# ---------- atașamente ----------

@router.get("/{email_id}/attachments/{attachment_id}")
def download_attachment(email_id: UUID, attachment_id: UUID, db: Session = Depends(get_db),
                        current_user: User = Depends(get_current_user)):
    email = _get_email(db, current_user, email_id)
    att = next((a for a in email.attachments if a.id == attachment_id), None)
    if att is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Atașamentul nu a fost găsit.")
    service = _gmail_service(_require_account(db, current_user))
    try:
        content = gmail.get_attachment_bytes(service, email.provider_message_id, att.provider_attachment_id)
    except gmail.GmailError as err:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(err))
    return _file_response(content, att.filename, att.mime_type)


@router.get("/drafts/{draft_id}/attachments/{attachment_id}")
def download_draft_attachment(draft_id: UUID, attachment_id: UUID, db: Session = Depends(get_db),
                              current_user: User = Depends(get_current_user)):
    att = (db.query(EmailOutgoingAttachment)
           .join(EmailOutgoing, EmailOutgoing.id == EmailOutgoingAttachment.outgoing_id)
           .filter(EmailOutgoingAttachment.id == attachment_id, EmailOutgoing.id == draft_id,
                   EmailOutgoing.user_id == current_user.id).first())
    if att is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Atașamentul nu a fost găsit.")
    return _file_response(att.content, att.filename, att.mime_type)


def _file_response(content: bytes, filename: str, mime_type: Optional[str]) -> Response:
    from urllib.parse import quote
    return Response(content=content, media_type=mime_type or "application/octet-stream",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"})


# ---------- acțiuni sugerate ----------

def _get_action(email: Email, action_id: UUID) -> EmailSuggestedAction:
    action = next((a for a in email.suggested_actions if a.id == action_id), None)
    if action is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Acțiunea nu a fost găsită.")
    if action.status not in ("suggested", "failed"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Acțiunea a fost deja procesată.")
    return action


@router.post("/{email_id}/actions/{action_id}/execute")
def execute_action(email_id: UUID, action_id: UUID, payload: Optional[EmailActionExecuteRequest] = None,
                   db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Confirmarea utilizatorului pentru o acțiune propusă de agent.
    * calendar  -> evenimentul e creat (cu verificare de conflicte) și trimis în Google Calendar;
    * task / reminder -> marcate ca acceptate (vor fi preluate de agentul de task-uri, Scribe)."""
    email = _get_email(db, current_user, email_id)
    action = _get_action(email, action_id)
    data = {**_loads(action.payload, {}), **(payload.model_dump(exclude_none=True) if payload else {})}
    workflow_id = _email_workflow(db, current_user, email)
    action.decided_at = datetime.now()
    google_status = None

    if action.action_type == "calendar":
        missing = [k for k in ("title", "date", "start_time", "end_time") if not data.get(k)]
        if missing:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Lipsesc câmpurile pentru eveniment: {', '.join(missing)}.")
        try:
            created = calendar_tools.create_event_checked(db, current_user.id, workflow_id, data["title"],
                                                          data["date"], data["start_time"], data["end_time"])
        except calendar_tools.ToolError as err:
            action.status, action.result = "failed", json.dumps({"error": str(err)}, ensure_ascii=False)
            db.add(ExecutionLog(workflow_id=workflow_id, agent_name=APPROVAL_GATE, tool_name="create_calendar_event",
                                input_payload=json.dumps(data, ensure_ascii=False),
                                output_payload=action.result, success=False))
            db.commit()
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(err))
        action.status, action.result = "done", json.dumps(created, ensure_ascii=False)
        db.add(ExecutionLog(workflow_id=workflow_id, agent_name=APPROVAL_GATE, tool_name="create_calendar_event",
                            input_payload=json.dumps(data, ensure_ascii=False),
                            output_payload=action.result, success=True))
        db.commit()
        event = db.query(CalendarEvent).filter(CalendarEvent.id == UUID(created["event_id"])).first()
        if event is not None:
            google_status = google_calendar.push_event(db, event)
            if google_status == google_calendar.SYNCED:
                db.commit()
    else:
        action.payload = json.dumps(data, ensure_ascii=False)
        action.status, action.result = "done", json.dumps({"accepted": True})
        db.add(ExecutionLog(workflow_id=workflow_id, agent_name=EMAIL_AGENT, tool_name=f"accept_{action.action_type}",
                            input_payload=action.payload, output_payload=action.result, success=True))
        db.commit()

    db.refresh(email)
    return {"success": True, "google_calendar": google_status,
            "email": _serialize_detail(email, gmail.get_account(db, current_user.id))}


@router.post("/{email_id}/actions/{action_id}/dismiss")
def dismiss_action(email_id: UUID, action_id: UUID, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_user)):
    email = _get_email(db, current_user, email_id)
    action = _get_action(email, action_id)
    action.status, action.decided_at = "dismissed", datetime.now()
    db.commit()
    db.refresh(email)
    return _serialize_detail(email, gmail.get_account(db, current_user.id))
