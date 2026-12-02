from fastapi import FastAPI
from sqlalchemy import text

from app.db import engine
from app.routers import agent_kit, auth, ingest, invites, orgs, repos, tokens

app = FastAPI(title="Overlap")
app.include_router(auth.router)
app.include_router(orgs.router)
app.include_router(invites.router)
app.include_router(tokens.router)
app.include_router(repos.router)
app.include_router(ingest.router)
app.include_router(agent_kit.router)


@app.get("/api/health")
def health():
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok", "database": "ok"}
