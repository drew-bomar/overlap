from fastapi import APIRouter, HTTPException

from app.ask import AskOut, AskRequest, ask
from app.deps import CurrentUser, DbSession, Member
from app.models import Repo

router = APIRouter(tags=["ask"])


@router.post("/api/orgs/{org_id}/ask", response_model=AskOut)
def ask_overlap(
    org_id: int, body: AskRequest, member: Member, user: CurrentUser, db: DbSession
):
    """Answer a member's question about the board. Can take several seconds in live
    mode (Claude may call a few tools), so the browser shows a thinking state."""
    if body.repo_id is not None:
        repo = db.get(Repo, body.repo_id)
        if repo is None or repo.org_id != org_id:
            raise HTTPException(404, "Repository not found")
    return ask(db, org_id, user, body)
