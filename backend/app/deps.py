from datetime import datetime, timezone
from typing import Annotated

from fastapi import Cookie, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import LoginSession, User
from app.security import hash_token

SESSION_COOKIE = "overlap_session"

DbSession = Annotated[Session, Depends(get_db)]


def get_current_user(
    db: DbSession,
    token: Annotated[str | None, Cookie(alias=SESSION_COOKIE)] = None,
) -> User:
    user = None
    if token:
        user = db.scalar(
            select(User)
            .join(LoginSession, LoginSession.user_id == User.id)
            .where(
                LoginSession.token_hash == hash_token(token),
                LoginSession.expires_at > datetime.now(timezone.utc),
            )
        )
    if user is None:
        raise HTTPException(401, "Not logged in")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]
