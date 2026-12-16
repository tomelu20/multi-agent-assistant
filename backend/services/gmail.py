"""Integrarea cu Gmail (citire inbox + trimitere răspunsuri).

Fluxul de conectare este identic cu cel de la Google Calendar:
  1. Frontend-ul obține un *authorization code* prin Google Identity Services
     (scope `gmail.modify`) și îl trimite la `POST /api/emails/account/connect`.
  2. Backend-ul schimbă codul pe un refresh token și îl salvează în `email_accounts`.

`gmail.modify` permite citirea, trimiterea și modificarea etichetelor (citit/necitit,
arhivare), dar NU ștergerea definitivă a mesajelor.
"""
import base64
import logging
import mimetypes
import re
from datetime import datetime, timedelta
from email.message import EmailMessage
from email.utils import formataddr, getaddresses, make_msgid, parseaddr
from html.parser import HTMLParser
from typing import Any, Dict, Iterable, List, Optional, Tuple
from uuid import UUID

import requests
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from sqlalchemy.orm import Session

from config import settings
from models import Email, EmailAccount, EmailOutgoing

logger = logging.getLogger(__name__)

GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify"
TOKEN_URI = "https://oauth2.googleapis.com/token"
REVOKE_URI = "https://oauth2.googleapis.com/revoke"

MAX_BODY_CHARS = 100_000  # protecție pentru newslettere uriașe


class GmailError(Exception):
    """Eroare afișabilă utilizatorului (mesaj în română)."""


def is_configured() -> bool:
    return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)


def get_account(db: Session, user_id: UUID) -> Optional[EmailAccount]:
    return db.query(EmailAccount).filter(EmailAccount.user_id == user_id).first()


# ---------- conectare / deconectare ----------

def connect(db: Session, user_id: UUID, code: str) -> EmailAccount:
    if not is_configured():
        raise GmailError("Integrarea Gmail nu este configurată pe server (lipsește GOOGLE_CLIENT_SECRET).")

    try:
        resp = requests.post(TOKEN_URI, data={
            "code": code,
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "redirect_uri": "postmessage",  # codurile GIS din popup
            "grant_type": "authorization_code",
        }, timeout=15)
    except requests.RequestException as err:
        raise GmailError("Nu s-a putut contacta Google. Încearcă din nou.") from err

    tokens = resp.json() if resp.content else {}
    if resp.status_code != 200:
        logger.warning("Schimbul codului Gmail a eșuat: %s", tokens)
        raise GmailError("Google a refuzat autorizarea. Încearcă să te conectezi din nou.")
    if GMAIL_SCOPE not in (tokens.get("scope") or "").split():
        raise GmailError("Nu ai acordat permisiunea de acces la Gmail.")

    account = get_account(db, user_id)
    refresh_token = tokens.get("refresh_token") or (account.refresh_token if account else None)
    if not refresh_token:
        raise GmailError(
            "Google nu a trimis un refresh token. Elimină accesul aplicației din contul Google "
            "(myaccount.google.com/permissions) și conectează-te din nou."
        )

    creds = Credentials(token=tokens.get("access_token"), refresh_token=refresh_token, token_uri=TOKEN_URI,
                        client_id=settings.GOOGLE_CLIENT_ID, client_secret=settings.GOOGLE_CLIENT_SECRET,
                        scopes=[GMAIL_SCOPE])
    try:
        profile = build("gmail", "v1", credentials=creds, cache_discovery=False).users().getProfile(userId="me").execute()
    except (HttpError, GoogleAuthError) as err:
        raise GmailError("Nu am putut citi profilul Gmail.") from err
    address = profile.get("emailAddress")

    if account is not None and account.email_address.lower() != (address or "").lower():
        # Alt cont Gmail decât cel conectat anterior: emailurile vechi nu mai sunt valide.
        _delete_user_mail(db, user_id)
        account = None

    if account is None:
        # Nu importăm tot istoricul inboxului: doar ce vine după conectare (+ câteva zile).
        account = EmailAccount(user_id=user_id, provider="gmail", email_address=address, refresh_token=refresh_token,
                               sync_since=datetime.now() - timedelta(days=settings.EMAIL_INITIAL_BACKFILL_DAYS))
        db.add(account)
    else:
        account.refresh_token = refresh_token
    db.commit()
    db.refresh(account)
    return account


def _delete_user_mail(db: Session, user_id: UUID) -> None:
    """Șterge emailurile sincronizate și ciornele (FK-urile NO ACTION impun ordinea)."""
    db.query(EmailOutgoing).filter(EmailOutgoing.user_id == user_id).delete(synchronize_session=False)
    for email in db.query(Email).filter(Email.user_id == user_id).all():
        db.delete(email)  # cascadă ORM: atașamente, sugestii, acțiuni
    db.flush()
    db.query(EmailAccount).filter(EmailAccount.user_id == user_id).delete(synchronize_session=False)
    db.flush()


def disconnect(db: Session, user_id: UUID) -> None:
    account = get_account(db, user_id)
    if account is None:
        return
    try:
        requests.post(REVOKE_URI, params={"token": account.refresh_token}, timeout=10)
    except requests.RequestException:
        logger.warning("Revocarea token-ului Gmail a eșuat pentru utilizatorul %s", user_id)
    _delete_user_mail(db, user_id)
    db.commit()


# ---------- client Gmail ----------

def service_for(account: EmailAccount):
    creds = Credentials(
        token=None,
        refresh_token=account.refresh_token,
        token_uri=TOKEN_URI,
        client_id=settings.GOOGLE_CLIENT_ID,
        client_secret=settings.GOOGLE_CLIENT_SECRET,
        scopes=[GMAIL_SCOPE],
    )
    try:
        creds.refresh(Request())
    except GoogleAuthError as err:
        raise GmailError("Accesul la Gmail a expirat sau a fost revocat. Reconectează contul.") from err
    return build("gmail", "v1", credentials=creds, cache_discovery=False)


def list_message_ids(service, query: str, max_results: int) -> List[str]:
    """ID-urile mesajelor care corespund query-ului (cele mai noi primele), cu paginare.
    Spam și Trash sunt excluse implicit (includeSpamTrash=False)."""
    ids: List[str] = []
    page_token = None
    try:
        while len(ids) < max_results:
            resp = service.users().messages().list(
                userId="me", q=query, maxResults=min(500, max_results - len(ids)), pageToken=page_token,
            ).execute()
            ids.extend(m["id"] for m in resp.get("messages", []))
            page_token = resp.get("nextPageToken")
            if not page_token:
                break
    except HttpError as err:
        raise GmailError("Nu am putut citi lista de emailuri din Gmail.") from err
    return ids


def fetch_message(service, message_id: str) -> Dict[str, Any]:
    try:
        raw = service.users().messages().get(userId="me", id=message_id, format="full").execute()
    except HttpError as err:
        raise GmailError(f"Nu am putut citi emailul {message_id}.") from err
    return parse_message(raw)


def get_attachment_bytes(service, message_id: str, attachment_id: str) -> bytes:
    try:
        att = service.users().messages().attachments().get(
            userId="me", messageId=message_id, id=attachment_id).execute()
    except HttpError as err:
        raise GmailError("Atașamentul nu a putut fi descărcat din Gmail.") from err
    return base64.urlsafe_b64decode(att.get("data", ""))


def modify_labels(service, message_id: str, add: Iterable[str] = (), remove: Iterable[str] = ()) -> None:
    """Best effort: marcare citit/necitit, arhivare, stea."""
    try:
        service.users().messages().modify(
            userId="me", id=message_id,
            body={"addLabelIds": list(add), "removeLabelIds": list(remove)}).execute()
    except HttpError as err:
        logger.warning("Etichetele mesajului %s nu au putut fi modificate: %s", message_id, err)


def send_raw(service, mime: EmailMessage, thread_id: Optional[str] = None) -> Dict[str, Any]:
    body: Dict[str, Any] = {"raw": base64.urlsafe_b64encode(mime.as_bytes()).decode("ascii")}
    if thread_id:
        body["threadId"] = thread_id
    try:
        return service.users().messages().send(userId="me", body=body).execute()
    except HttpError as err:
        status = getattr(err.resp, "status", None)
        raise GmailError(f"Gmail a refuzat trimiterea mesajului (cod {status}).") from err


# ---------- parsarea mesajelor ----------

class _HTMLText(HTMLParser):
    """Conversie minimală HTML -> text, pentru emailurile fără parte text/plain."""
    BLOCK = {"p", "div", "br", "tr", "li", "h1", "h2", "h3", "h4", "table"}

    def __init__(self):
        super().__init__()
        self.parts: List[str] = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self._skip += 1
        elif tag in self.BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if not self._skip:
            self.parts.append(data)


def html_to_text(html: str) -> str:
    parser = _HTMLText()
    parser.feed(html or "")
    text = "".join(parser.parts)
    return re.sub(r"\n\s*\n+", "\n\n", text).strip()


def _decode(data: Optional[str]) -> str:
    if not data:
        return ""
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", errors="replace")


def _walk(part: Dict[str, Any], out: Dict[str, Any]) -> None:
    mime = part.get("mimeType", "")
    body = part.get("body", {}) or {}
    filename = part.get("filename") or ""
    if filename and body.get("attachmentId"):
        out["attachments"].append({
            "attachment_id": body["attachmentId"],
            "filename": filename,
            "mime_type": mime or "application/octet-stream",
            "size_bytes": body.get("size"),
        })
    elif mime == "text/plain" and not out["text"]:
        out["text"] = _decode(body.get("data"))
    elif mime == "text/html" and not out["html"]:
        out["html"] = _decode(body.get("data"))
    for sub in part.get("parts", []) or []:
        _walk(sub, out)


def _addresses(value: Optional[str]) -> List[Dict[str, str]]:
    return [{"name": n, "email": e} for n, e in getaddresses([value or ""]) if e]


def parse_message(raw: Dict[str, Any]) -> Dict[str, Any]:
    payload = raw.get("payload", {}) or {}
    headers = {h["name"].lower(): h["value"] for h in payload.get("headers", [])}
    content = {"text": "", "html": "", "attachments": []}
    _walk(payload, content)

    from_name, from_email = parseaddr(headers.get("from", ""))
    reply_to = parseaddr(headers.get("reply-to", ""))[1] or None
    text = content["text"] or html_to_text(content["html"])
    labels = raw.get("labelIds", []) or []
    received = datetime.fromtimestamp(int(raw.get("internalDate", "0")) / 1000) if raw.get("internalDate") else datetime.now()

    return {
        "provider_message_id": raw["id"],
        "thread_id": raw.get("threadId"),
        "rfc_message_id": headers.get("message-id"),
        "references_header": headers.get("references"),
        "from_name": from_name or None,
        "from_email": from_email or "necunoscut",
        "reply_to": reply_to,
        "to": _addresses(headers.get("to")),
        "cc": _addresses(headers.get("cc")),
        "subject": headers.get("subject", ""),
        "snippet": (raw.get("snippet") or "")[:500],
        "body_text": text[:MAX_BODY_CHARS],
        "body_html": (content["html"] or None) and content["html"][:MAX_BODY_CHARS],
        "received_at": received,
        "is_read": "UNREAD" not in labels,
        "is_starred": "STARRED" in labels,
        "attachments": content["attachments"],
    }


# ---------- construirea mesajelor trimise ----------

def reply_subject(subject: Optional[str], forward: bool = False) -> str:
    subject = (subject or "").strip()
    prefix = "Fwd:" if forward else "Re:"
    if re.match(rf"^{prefix}", subject, re.IGNORECASE):
        return subject
    return f"{prefix} {subject}".strip()


def build_mime(
    sender: str,
    sender_name: Optional[str],
    to: List[str],
    cc: List[str],
    bcc: List[str],
    subject: str,
    body: str,
    attachments: List[Tuple[str, str, bytes]],
    in_reply_to: Optional[str] = None,
    references: Optional[str] = None,
) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = formataddr((sender_name, sender)) if sender_name else sender
    msg["To"] = ", ".join(to)
    if cc:
        msg["Cc"] = ", ".join(cc)
    if bcc:
        # Gmail folosește Bcc pentru livrare și îl elimină din mesajul văzut de destinatari.
        msg["Bcc"] = ", ".join(bcc)
    msg["Subject"] = subject
    msg["Message-ID"] = make_msgid(domain=sender.split("@")[-1] if "@" in sender else None)
    if in_reply_to:
        # Fără aceste header-e, răspunsul apare ca o conversație nouă la destinatar.
        msg["In-Reply-To"] = in_reply_to
        msg["References"] = f"{references} {in_reply_to}".strip() if references else in_reply_to
    msg.set_content(body)
    for filename, mime_type, data in attachments:
        mime_type = mime_type or mimetypes.guess_type(filename)[0] or "application/octet-stream"
        maintype, _, subtype = mime_type.partition("/")
        msg.add_attachment(data, maintype=maintype or "application", subtype=subtype or "octet-stream",
                           filename=filename)
    return msg
