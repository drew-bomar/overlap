from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.deps import Admin, CurrentUser, DbSession
from app.models import Invite, Membership, Organization
from app.security import new_token

router = APIRouter(prefix="/api", tags=["invites"])

INVITE_LENGTH = timedelta(days=7)


class InviteOut(BaseModel):
    code: str
    expires_at: datetime


class InvitePreview(BaseModel):
    org_id: int
    org_name: str


def find_valid_invite(db: DbSession, code: str) -> Invite:
    invite = db.scalar(
        select(Invite).where(
            Invite.code == code, Invite.expires_at > datetime.now(timezone.utc)
        )
    )
    if invite is None:
        raise HTTPException(404, "Invite not found or expired")
    return invite


@router.post("/orgs/{org_id}/invites", status_code=201, response_model=InviteOut)
def create_invite(org_id: int, admin: Admin, db: DbSession):
    invite = Invite(
        org_id=org_id,
        code=new_token(),
        expires_at=datetime.now(timezone.utc) + INVITE_LENGTH,
    )
    db.add(invite)
    db.commit()
    return InviteOut(code=invite.code, expires_at=invite.expires_at)


@router.get("/invites/{code}", response_model=InvitePreview)
def preview_invite(code: str, user: CurrentUser, db: DbSession):
    invite = find_valid_invite(db, code)
    org = db.get(Organization, invite.org_id)
    return InvitePreview(org_id=org.id, org_name=org.name)


@router.post("/invites/{code}/accept", response_model=InvitePreview)
def accept_invite(code: str, user: CurrentUser, db: DbSession):
    """Join once even when two tabs accept the same reusable invite concurrently."""
    invite = find_valid_invite(db, code)
    # reusable link: joining twice is a no-op
    db.execute(
        insert(Membership)
        .values(user_id=user.id, org_id=invite.org_id)
        .on_conflict_do_nothing()
    )
    db.commit()
    org = db.get(Organization, invite.org_id)
    return InvitePreview(org_id=org.id, org_name=org.name)
