from fastapi import FastAPI
from sqlalchemy import text

from app.db import engine
from app.routers import auth

app = FastAPI(title="Overlap")
app.include_router(auth.router)


@app.get("/api/health")
def health():
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok", "database": "ok"}
