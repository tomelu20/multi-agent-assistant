import os
from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from apscheduler.schedulers.background import BackgroundScheduler
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from config import settings
from routes.login_routes import router as login_router
from routes.register_routes import router as register_router
from routes.google_auth_routes import router as google_auth_router
from routes.calendar_routes import router as calendar_router
from routes.chat_routes import router as chat_router
from routes import memory_routes
from routes.email_routes import router as email_router, auto_sync_all_accounts
from routes.project_routes import router as project_router
from routes.agents_routes import router as agents_router
from database import engine
from models import ProjectPlan

scheduler = BackgroundScheduler()

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Tabela pentru „Get My Project Done” (vezi database/migrate_project_plans.sql); creată doar dacă lipsește.
    ProjectPlan.__table__.create(bind=engine, checkfirst=True)
    if settings.EMAIL_AUTO_SYNC_MINUTES > 0:
        # Emailurile noi apar fără ca utilizatorul să apese ↻ (max_instances=1: nu se suprapun rulările).
        scheduler.add_job(auto_sync_all_accounts, "interval", minutes=settings.EMAIL_AUTO_SYNC_MINUTES,
                          id="email_auto_sync", max_instances=1, coalesce=True, replace_existing=True)
    scheduler.start()
    yield
    scheduler.shutdown()

app = FastAPI(
    title = "ProductivityAssistant API",
    lifespan = lifespan
)

app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

origins = [origin.strip() for origin in settings.CORS_ORIGINS.split(",")]

app.add_middleware(
    CORSMiddleware,
    allow_origins = origins,
    allow_credentials = True,
    allow_methods = ["*"],
    allow_headers = ["*"]
)

app.include_router(login_router)
app.include_router(register_router)
app.include_router(google_auth_router)
app.include_router(calendar_router)
app.include_router(chat_router)
app.include_router(memory_routes.router)
app.include_router(email_router)
app.include_router(project_router)
app.include_router(agents_router)

@app.get("/")
def root():
    return {"message": "Backend ON for ProductivityAssistant"}