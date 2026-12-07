from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints

# what is happening in agent-neutral words, every adapter must produce one of these
EventType = Literal[
    "session_start", "prompt", "pre_tool", "tool_use", "stop", "session_end"
]
# which kind of tool, for the tool events only
Kind = Literal["read", "edit", "write", "bash", "push", "search", "other"]
MAX_REPO_FILES = 5000
RepoPath = Annotated[str, StringConstraints(max_length=500)]


class GitContext(BaseModel):
    """Facts that only the developer's machine knows. The hook script fills these in."""

    remote: str | None = None
    branch: str | None = Field(None, max_length=255)
    base_commit: str | None = Field(None, max_length=64)
    root: str | None = None
    # repo-relative files a Bash command wrote to (the hook brackets each Bash call)
    changed_files: list[str] = Field(default_factory=list, max_length=50)


class IngestRequest(BaseModel):
    """What the hook script POSTs to /api/ingest. Payload contains the raw hook JSON from coding agent"""

    agent_kind: str = Field(max_length=30)
    git: GitContext
    payload: dict[str, Any]
    # the repo's tracked file paths (`git ls-files`), sent with SessionStart for the map
    repo_files: list[RepoPath] | None = Field(None, max_length=MAX_REPO_FILES)


class NormalizedEvent(BaseModel):
    """The contract: every agent's raw hook JSON becomes this shape."""

    external_session_id: str = Field(min_length=1, max_length=100)
    event_type: EventType
    turn_external_id: str | None = Field(None, max_length=100)
    tool_use_id: str | None = Field(None, max_length=100)
    kind: Kind | None = None
    target: str | None = None
    goal: str | None = None
    summary: str | None = None
