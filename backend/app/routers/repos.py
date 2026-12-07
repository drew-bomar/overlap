from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.deps import Admin, DbSession, Member
from app.models import Repo
from app.remotes import normalize_remote
from app.realtime import publish

router = APIRouter(prefix="/api/orgs/{org_id}/repos", tags=["repos"])


class RepoIn(BaseModel):
    remote: str = Field(min_length=1, max_length=255)


class RepoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    remote: str


@router.post("", status_code=201, response_model=RepoOut)
def connect_repo(org_id: int, body: RepoIn, admin: Admin, db: DbSession):
    """Connect a repository and invalidate the org's live snapshots."""
    try:
        remote = normalize_remote(body.remote)
    except ValueError as err:
        raise HTTPException(422, str(err))
    repo = Repo(org_id=org_id, remote=remote)
    db.add(repo)
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "That repo is already connected")
    publish(org_id, "repos.updated", {"repo_id": repo.id})
    return repo


@router.get("", response_model=list[RepoOut])
def list_repos(org_id: int, member: Member, db: DbSession):
    return db.scalars(
        select(Repo).where(Repo.org_id == org_id).order_by(Repo.remote)
    ).all()


@router.delete("/{repo_id}", status_code=204)
def disconnect_repo(org_id: int, repo_id: int, admin: Admin, db: DbSession):
    """Remove a repository and its history, then refresh every connected board."""
    repo = db.get(Repo, repo_id)
    if repo is None or repo.org_id != org_id:
        raise HTTPException(404, "Repo not found")
    db.delete(repo)
    db.commit()
    publish(org_id, "repos.updated", {"repo_id": repo_id})
