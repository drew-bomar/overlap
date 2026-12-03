from datetime import datetime, timezone
from typing import Annotated

from fastapi import Cookie, Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import ApiToken, LoginSession, Membership, User
from app.security import hash_token

SESSION_COOKIE = "overlap_session"

DbSession = Annotated[Session, Depends(get_db)]


def user_for_login(db: Session, token: str | None) -> User | None:
    """Look up the user behind a login cookie value; None if missing or expired."""
    if not token:
        return None
    return db.scalar(
        select(User)
        .join(LoginSession, LoginSession.user_id == User.id)
        .where(
            LoginSession.token_hash == hash_token(token),
            LoginSession.expires_at > datetime.now(timezone.utc),
        )
    )


def get_current_user(
    db: DbSession,
    token: Annotated[str | None, Cookie(alias=SESSION_COOKIE)] = None,
) -> User:
    user = user_for_login(db, token)
    if user is None:
        raise HTTPException(401, "Not logged in")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def get_membership(org_id: int, user: CurrentUser, db: DbSession) -> Membership:
    membership = db.get(Membership, (user.id, org_id))
    if membership is None:
        # 404, not 403, so outsiders can't tell which orgs exist
        raise HTTPException(404, "Organization not found")
    return membership


Member = Annotated[Membership, Depends(get_membership)]


def require_admin(membership: Member) -> Membership:
    if membership.role != "admin":
        raise HTTPException(403, "Only org admins can do that")
    return membership


Admin = Annotated[Membership, Depends(require_admin)]


def get_api_token(
    db: DbSession,
    authorization: Annotated[str | None, Header()] = None,
) -> ApiToken:
    """For the hook script and MCP server: `Authorization: Bearer ovl_...`."""
    scheme, _, token = (authorization or "").partition(" ")
    row = None
    if scheme.lower() == "bearer" and token:
        row = db.scalar(
            select(ApiToken).where(
                ApiToken.token_hash == hash_token(token),
                ApiToken.revoked_at.is_(None),
            )
        )
    if row is None:
        raise HTTPException(401, "Invalid or revoked API token")
    return row


# the token row carries both user_id and org_id, so ingest knows who and where
TokenAuth = Annotated[ApiToken, Depends(get_api_token)]
