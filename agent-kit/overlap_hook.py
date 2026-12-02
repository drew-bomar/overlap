#!/usr/bin/env python3
"""Overlap hook: Claude Code runs this on every hook event and pipes the event JSON to stdin.

Stdlib only and Python 3.8+ compatible, because it runs with whatever python3 the
developer has. It must never break the developer's session: any failure exits 0 quietly.
"""

import json
import os
import subprocess
import sys
import urllib.request

CONFIG_PATH = os.path.expanduser("~/.config/overlap/config.json")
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
    send(
        url,
        token,
        {
            "agent_kind": "claude_code",
            "git": git_context(cwd),
            "payload": trim(payload),
        },
    )


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass  # fail open: Overlap problems must never affect the agent
    sys.exit(0)
