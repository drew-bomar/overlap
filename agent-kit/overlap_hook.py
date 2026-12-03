#!/usr/bin/env python3
"""Overlap hook: Claude Code runs this on every hook event and pipes the event JSON to stdin.

Stdlib only and Python 3.8+ compatible, because it runs with whatever python3 the
developer has. It must never break the developer's session: any failure exits 0 quietly.
"""

import json
import os
import re
import subprocess
import sys
import time
import urllib.request

CONFIG_PATH = os.path.expanduser("~/.config/overlap/config.json")
# Bash start times, one file per tool_use_id, so PostToolUse knows when the command began
PENDING_DIR = os.path.expanduser("~/.config/overlap/pending")
SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,100}$")  # tool_use_id becomes a filename
MAX_CHANGED = 50
MAX_REPO_FILES = 5000  # the server's limit too; huge repos send their first 5000 paths
STALE_PENDING = 3600  # seconds; leftovers from interrupted commands
POST_TIMEOUT = 1.5  # seconds; SessionEnd hooks only get ~1.5s total
GIT_TIMEOUT = 0.5
MAX_TEXT = 1000  # the server only keeps the first line of prompts / replies
# the only tool_input fields the server's adapter reads; drops file contents and diffs
KEEP_TOOL_INPUT = ("file_path", "notebook_path", "command", "pattern")


def load_config():
    """Read the server URL and API token, from env vars first, then the config file.

    Returns (url, token); either may be None if Overlap isn't set up on this machine.
    """
    url = os.environ.get("OVERLAP_URL")
    token = os.environ.get("OVERLAP_TOKEN")
    if not (url and token) and os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH) as f:
            config = json.load(f)
        url = url or config.get("url")
        token = token or config.get("token")
    return url, token


def git(cwd, *args):
    """Run one git command in cwd and return its output lines, or [] if it fails."""
    try:
        result = subprocess.run(
            ["git", "-C", cwd, *args],
            capture_output=True,
            text=True,
            timeout=GIT_TIMEOUT,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    return result.stdout.splitlines() if result.returncode == 0 else []


def git_context(cwd):
    """Describe the repo the agent is working in: remote URL, branch, commit and root folder.

    All values are None outside a git repo; the server then drops the event.
    """
    remote = git(cwd, "remote", "get-url", "origin")
    # one git call, three answers: root folder, commit hash, branch name
    # (--abbrev-ref applies to every HEAD after it, so the full-hash HEAD goes first)
    info = git(cwd, "rev-parse", "--show-toplevel", "HEAD", "--abbrev-ref", "HEAD")
    root, commit, branch = info if len(info) == 3 else (None, None, None)
    return {
        "remote": remote[0] if remote else None,
        "branch": branch,
        "base_commit": commit,
        "root": root,
    }


def repo_files(root):
    """The repo's tracked file paths for Overlap's repository map: names only, never contents."""
    if not root:
        return []
    # quotePath=false: print non-ASCII names as-is instead of escaped
    return git(root, "-c", "core.quotePath=false", "ls-files")[:MAX_REPO_FILES]


def mark_bash_start(tool_use_id):
    """Save the moment a Bash command starts, keyed by its tool_use_id."""
    os.makedirs(PENDING_DIR, exist_ok=True)
    with open(os.path.join(PENDING_DIR, tool_use_id), "w") as f:
        f.write(str(time.time()))


def pop_bash_start(tool_use_id):
    """Return (and forget) when this Bash command started, or None if we never saw it start."""
    path = os.path.join(PENDING_DIR, tool_use_id)
    try:
        with open(path) as f:
            started = float(f.read())
        os.remove(path)
        return started
    except (OSError, ValueError):
        return None


def clear_stale_pending():
    """Delete start markers whose PostToolUse never came (e.g. the user interrupted)."""
    if not os.path.isdir(PENDING_DIR):
        return
    cutoff = time.time() - STALE_PENDING
    for name in os.listdir(PENDING_DIR):
        path = os.path.join(PENDING_DIR, name)
        try:
            if os.path.getmtime(path) < cutoff:
                os.remove(path)
        except OSError:
            pass


def files_changed_since(root, started):
    """Repo-relative paths written to since `started`, i.e. by the Bash command that just ran.

    git lists the candidates (modified or new files); each file's modified time says when.
    """
    changed = []
    for path in git(root, "ls-files", "--modified", "--others", "--exclude-standard"):
        try:
            if os.path.getmtime(os.path.join(root, path)) >= started:
                changed.append(path)
        except OSError:
            pass  # deleted files have no modified time
    return sorted(set(changed))[:MAX_CHANGED]


def track_bash(payload, context):
    """Bracket each Bash call: remember its start, then report the files it changed.

    Adds context["changed_files"] on PostToolUse so edits made through shell
    commands show up like Edit tool calls.
    """
    tool_use_id = payload.get("tool_use_id")
    if payload.get("tool_name") != "Bash" or not SAFE_ID.match(str(tool_use_id)):
        return
    event = payload.get("hook_event_name")
    if event == "PreToolUse":
        mark_bash_start(tool_use_id)
    elif event in ("PostToolUse", "PostToolUseFailure"):
        started = pop_bash_start(tool_use_id)
        if started is not None and context["root"]:
            context["changed_files"] = files_changed_since(context["root"], started)


def trim(payload):
    """Remove what the server doesn't need: file contents, tool output, long text.

    Keeps uploads small and keeps code off the shared board.
    """
    payload = dict(payload)
    payload.pop("tool_response", None)
    tool_input = payload.get("tool_input")
    if isinstance(tool_input, dict):
        payload["tool_input"] = {
            k: v for k, v in tool_input.items() if k in KEEP_TOOL_INPUT
        }
    for key in ("prompt", "last_assistant_message"):
        if isinstance(payload.get(key), str):
            payload[key] = payload[key][:MAX_TEXT]
    return payload


def send(url, token, body):
    """POST the event to the Overlap server's ingest endpoint; the response is ignored."""
    request = urllib.request.Request(
        url.rstrip("/") + "/api/ingest",
        data=json.dumps(body).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
        },
        method="POST",
    )
    urllib.request.urlopen(request, timeout=POST_TIMEOUT).close()


def main():
    """Read the hook event from stdin, add git context, and send it to Overlap."""
    url, token = load_config()
    if not (url and token):
        return
    payload = json.load(sys.stdin)
    cwd = payload.get("cwd") or os.getcwd()
    context = git_context(cwd)
    track_bash(payload, context)
    body = {"agent_kind": "claude_code", "git": context, "payload": trim(payload)}
    if payload.get("hook_event_name") == "SessionStart":
        clear_stale_pending()
        body["repo_files"] = repo_files(context["root"])
    send(url, token, body)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass  # fail open: Overlap problems must never affect the agent
    sys.exit(0)
