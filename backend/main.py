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

scheduler = BackgroundScheduler()

@asynccontextmanager
async def lifespan(app: FastAPI):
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

@app.get("/")
def root():
    return {"message": "Backend ON for ProductivityAssistant"}