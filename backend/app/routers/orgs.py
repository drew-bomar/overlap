from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.deps import CurrentUser, DbSession
from app.models import Membership, Organization

router = APIRouter(prefix="/api/orgs", tags=["orgs"])


class OrgIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class OrgOut(BaseModel):
    id: int
    name: str
    role: str


@router.post("", status_code=201, response_model=OrgOut)
def create_org(body: OrgIn, user: CurrentUser, db: DbSession):
    org = Organization(name=body.name)
    db.add(org)
    db.flush()
    db.add(Membership(user_id=user.id, org_id=org.id, role="admin"))
    db.commit()
    return OrgOut(id=org.id, name=org.name, role="admin")


@router.get("", response_model=list[OrgOut])
def list_my_orgs(user: CurrentUser, db: DbSession):
    rows = db.execute(
        select(Organization, Membership.role)
        .join(Membership, Membership.org_id == Organization.id)
        .where(Membership.user_id == user.id)
        .order_by(Organization.name)
    )
    return [OrgOut(id=org.id, name=org.name, role=role) for org, role in rows]
