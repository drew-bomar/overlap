from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select

from app.deps import DbSession, Member
from app.models import ApiToken
from app.security import hash_token, new_token

router = APIRouter(prefix="/api/orgs/{org_id}/tokens", tags=["tokens"])

TOKEN_PREFIX = "ovl_"


class TokenOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    prefix: str
    created_at: datetime
    revoked_at: datetime | None


class NewTokenOut(TokenOut):
    token: str


@router.post("", status_code=201, response_model=NewTokenOut)
def create_token(org_id: int, member: Member, db: DbSession):
    token = TOKEN_PREFIX + new_token()
    row = ApiToken(
        user_id=member.user_id,
        org_id=org_id,
        token_hash=hash_token(token),
        prefix=token[:8],
    )
    db.add(row)
    db.commit()
    # the only time the full token is ever returned
    return NewTokenOut(**TokenOut.model_validate(row).model_dump(), token=token)


@router.get("", response_model=list[TokenOut])
def list_my_tokens(org_id: int, member: Member, db: DbSession):
    return db.scalars(
        select(ApiToken)
        .where(ApiToken.org_id == org_id, ApiToken.user_id == member.user_id)
        .order_by(ApiToken.created_at.desc())
    ).all()


@router.delete("/{token_id}", status_code=204)
def revoke_token(org_id: int, token_id: int, member: Member, db: DbSession):
    row = db.get(ApiToken, token_id)
    if row is None or row.org_id != org_id or row.user_id != member.user_id:
        raise HTTPException(404, "Token not found")
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        db.commit()
