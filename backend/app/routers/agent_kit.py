from fastapi import APIRouter, HTTPException
from fastapi.responses import PlainTextResponse

from app.config import settings
from app.deps import DbSession, TokenAuth
from app.models import Organization, User

router = APIRouter(prefix="/api/agent-kit", tags=["agent-kit"])

# only these files may be downloaded; never build paths from user input
FILES = ("install.py", "overlap_hook.py")


@router.get("/check")
def check_token(token: TokenAuth, db: DbSession):
    """Let the installer confirm a token works before saving it.

    Returns the user and org names so the installer can say who it connected as.
    """
    user = db.get(User, token.user_id)
    org = db.get(Organization, token.org_id)
    return {"user": user.display_name, "org": org.name}


@router.get("/{name}", response_class=PlainTextResponse)
def download(name: str):
    """Serve the installer or hook script, so `curl .../install.py | python3 -` works."""
    if name not in FILES:
        raise HTTPException(404, "Not found")
    return (settings.agent_kit_dir / name).read_text()
