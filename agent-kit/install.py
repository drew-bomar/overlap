#!/usr/bin/env python3
"""Overlap installer: connects this machine's Claude Code sessions to an Overlap org.

Usage (the org settings page shows this command with your values filled in):
    curl -fsSL <url>/api/agent-kit/install.py | python3 - --url <url> --token ovl_...
    curl -fsSL <url>/api/agent-kit/install.py | python3 - --uninstall

Stdlib only and Python 3.8+ compatible. Safe to re-run: it updates in place.
"""

import argparse
import json
import os
import shutil
import sys
import urllib.error
import urllib.request

OVERLAP_DIR = os.path.expanduser("~/.config/overlap")
HOOK_PATH = os.path.join(OVERLAP_DIR, "overlap_hook.py")
CONFIG_PATH = os.path.join(OVERLAP_DIR, "config.json")
SETTINGS_PATH = os.path.expanduser("~/.claude/settings.json")
HOOK_MARKER = "overlap_hook.py"  # how we recognize our own entries in settings.json
EVENTS = (
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "Stop",
    "StopFailure",
    "SessionEnd",
)
TOOL_EVENTS = (
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
)  # these need a matcher; "*" = every tool


def fetch(url, token=None):
    """GET a URL from the Overlap server and return the body as text.

    Sends the API token as a Bearer header when given.
    """
    headers = {"Authorization": "Bearer " + token} if token else {}
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=10) as response:
        return response.read().decode()


def load_settings():
    """Read ~/.claude/settings.json as a dict, or {} if it doesn't exist yet."""
    if not os.path.exists(SETTINGS_PATH):
        return {}
    with open(SETTINGS_PATH) as f:
        return json.load(f)


def save_settings(settings):
    """Write settings.json, keeping a .bak copy of the previous version."""
    os.makedirs(os.path.dirname(SETTINGS_PATH), exist_ok=True)
    if os.path.exists(SETTINGS_PATH):
        shutil.copy(SETTINGS_PATH, SETTINGS_PATH + ".bak")
    with open(SETTINGS_PATH, "w") as f:
        json.dump(settings, f, indent=2)
        f.write("\n")


def remove_overlap_hooks(settings):
    """Strip every Overlap hook entry from settings, leaving the user's other hooks alone."""
    hooks = settings.get("hooks", {})
    for event in list(hooks):
        kept = []
        for group in hooks[event]:
            group["hooks"] = [
                h
                for h in group.get("hooks", [])
                if HOOK_MARKER not in h.get("command", "")
            ]
            if group["hooks"]:
                kept.append(group)
        if kept:
            hooks[event] = kept
        else:
            del hooks[event]
    if not hooks:
        settings.pop("hooks", None)


def add_overlap_hooks(settings):
    """Register the hook script for every event Overlap listens to.

    Uses this exact Python interpreter so the hook doesn't depend on PATH.
    """
    command = '"{}" "{}"'.format(sys.executable, HOOK_PATH)
    hooks = settings.setdefault("hooks", {})
    for event in EVENTS:
        group = {"hooks": [{"type": "command", "command": command, "timeout": 5}]}
        if event in TOOL_EVENTS:
            group["matcher"] = "*"
        hooks.setdefault(event, []).append(group)


def install(url, token):
    """Check the token, download the hook, save the config, and register the hooks."""
    url = url.rstrip("/")
    try:
        who = json.loads(fetch(url + "/api/agent-kit/check", token))
    except urllib.error.HTTPError as err:
        sys.exit(
            "Overlap rejected the token ({}). Generate a new one.".format(err.code)
        )
    except (urllib.error.URLError, OSError) as err:
        sys.exit("Could not reach Overlap at {}: {}".format(url, err))

    os.makedirs(OVERLAP_DIR, exist_ok=True)
    with open(HOOK_PATH, "w") as f:
        f.write(fetch(url + "/api/agent-kit/overlap_hook.py"))
    # the token is a secret: readable by this user only
    fd = os.open(CONFIG_PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump({"url": url, "token": token}, f, indent=2)

    settings = load_settings()
    remove_overlap_hooks(
        settings
    )  # re-running replaces old entries instead of duplicating
    add_overlap_hooks(settings)
    save_settings(settings)

    print("Overlap installed: {} in org {}.".format(who["user"], who["org"]))
    print("New Claude Code sessions in connected repos will now appear on the board.")


def uninstall():
    """Remove Overlap's hooks from settings.json and delete ~/.config/overlap."""
    settings = load_settings()
    remove_overlap_hooks(settings)
    save_settings(settings)
    shutil.rmtree(OVERLAP_DIR, ignore_errors=True)
    print("Overlap removed.")


def main():
    """Parse the command-line flags and run install or uninstall."""
    parser = argparse.ArgumentParser(description="Install the Overlap hook.")
    parser.add_argument(
        "--url", help="Overlap server, e.g. https://overlap.example.com"
    )
    parser.add_argument("--token", help="API token from your org settings page")
    parser.add_argument("--uninstall", action="store_true")
    args = parser.parse_args()

    if args.uninstall:
        uninstall()
    elif args.url and args.token:
        install(args.url, args.token)
    else:
        parser.error("--url and --token are required (or use --uninstall)")


if __name__ == "__main__":
    main()
