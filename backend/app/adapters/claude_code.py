import re
from typing import Any

from app.schemas import Kind, NormalizedEvent

# file is used to receive claude code's raw hook JSON triggered on an event --> adapt this into our normalized event format in schemas.py

# maps claude code tool name to our agent neutral kind, anything else falls into other
TOOL_KINDS: dict[str, Kind] = {
    "Read": "read",
    "Edit": "edit",
    "Write": "write",
    "NotebookEdit": "edit",
    "Bash": "bash",
    "Glob": "search",
    "Grep": "search",
}

GIT_PUSH = re.compile(r"\bgit\s+push\b")
MAX_TARGET = 500  # session_events.target is String(500)
MAX_LABEL = 300  # goal / summary length (turns.goal and turns.summary are String(300))
# first line only: enough to recognize the command without storing code from heredocs
MAX_COMMAND = 200


def first_line(text: Any, limit: int = MAX_LABEL) -> str | None:
    """The first line of some text, cut to `limit` characters; None if empty."""
    if not isinstance(text, str) or not text.strip():
        return None
    return text.strip().splitlines()[0][:limit]


def shorten(text: str, limit: int = MAX_LABEL) -> str:
    """Cut text to `limit` characters at a word boundary, ending in an ellipsis."""
    if len(text) <= limit:
        return text
    cut = text[: limit - 1].rsplit(" ", 1)[0] or text[: limit - 1]
    return cut.rstrip(" ,.;:") + "…"


def label(text: Any, whole: bool = False) -> str | None:
    """A readable goal or summary: the first line (or the whole text with whitespace
    collapsed, for prompts), shortened at a word boundary."""
    if not isinstance(text, str) or not text.strip():
        return None
    text = " ".join(text.split()) if whole else text.strip().splitlines()[0].strip()
    return shorten(text)


def repo_relative(path: str, root: str | None) -> str | None:
    """/Users/drew/clones/x/billing/api.py --> billing/api.py"""
    if not root:
        return None
    root = root.rstrip("/") + "/"
    if not path.startswith(root):
        return None  # outside the repo
    return path[len(root) :]


def tool_fields(payload: dict[str, Any], root: str | None) -> dict[str, Any]:
    """Extract tool metadata, ignoring malformed optional input fields."""
    tool_input = payload.get("tool_input") or {}
    if not isinstance(tool_input, dict):
        tool_input = {}
    name = payload.get("tool_name")
    kind = TOOL_KINDS.get(name, "other") if isinstance(name, str) else "other"
    target = None

    if kind == "bash":
        command = str(tool_input.get("command", ""))
        if GIT_PUSH.search(command):
            kind = "push"
        target = first_line(command, MAX_COMMAND)
    elif kind == "search":
        target = tool_input.get("pattern")
    elif kind != "other":
        path = tool_input.get("file_path") or tool_input.get("notebook_path")
        if isinstance(path, str):
            target = repo_relative(path, root)

    return {
        "kind": kind,
        "target": target[:MAX_TARGET] if isinstance(target, str) else None,
        "tool_use_id": payload.get("tool_use_id"),
    }


def normalize(payload: dict[str, Any], root: str | None) -> NormalizedEvent | None:
    """Raw Claude Code hook JSON -> NormalizedEvent. None means "ignore this"."""
    session_id = payload.get("session_id")
    if not isinstance(session_id, str):
        return None
    base = {
        "external_session_id": session_id,
        "turn_external_id": payload.get("prompt_id"),
    }

    match payload.get("hook_event_name"):
        case "SessionStart":
            return NormalizedEvent(**base, event_type="session_start")
        case "UserPromptSubmit":
            goal = label(payload.get("prompt"), whole=True)
            return NormalizedEvent(**base, event_type="prompt", goal=goal)
        case "PreToolUse":
            fields = tool_fields(payload, root)
            return NormalizedEvent(**base, event_type="pre_tool", **fields)
        # a failed command (e.g. tests exit 1) may still have edited files
        case "PostToolUse" | "PostToolUseFailure":
            fields = tool_fields(payload, root)
            return NormalizedEvent(**base, event_type="tool_use", **fields)
        # StopFailure = the turn died on an error; it still ends the turn
        case "Stop" | "StopFailure":
            summary = label(payload.get("last_assistant_message"))
            return NormalizedEvent(**base, event_type="stop", summary=summary)
        case "SessionEnd":
            return NormalizedEvent(**base, event_type="session_end")
        case _:
            return None
