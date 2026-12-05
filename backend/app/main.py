import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy import text

from app.db import engine
from app.routers import (
    agent_kit,
    ask,
    auth,
    board,
    ingest,
    invites,
    orgs,
    repos,
    tokens,
)
from app.sweeper import sweep_forever


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Start background jobs when the server boots and stop them on shutdown."""
    sweeper = asyncio.create_task(sweep_forever())
    yield
    sweeper.cancel()


app = FastAPI(title="Overlap", lifespan=lifespan)
app.include_router(auth.router)
app.include_router(orgs.router)
app.include_router(invites.router)
app.include_router(tokens.router)
app.include_router(repos.router)
app.include_router(ingest.router)
app.include_router(agent_kit.router)
app.include_router(board.router)
app.include_router(ask.router)


@app.get("/api/health")
def health():
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok", "database": "ok"}
