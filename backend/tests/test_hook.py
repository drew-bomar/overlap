import importlib.util
import os
import subprocess
import time
from pathlib import Path

import pytest

# the hook lives outside the backend package, so load it from its file
HOOK_FILE = Path(__file__).resolve().parents[2] / "agent-kit" / "overlap_hook.py"
spec = importlib.util.spec_from_file_location("overlap_hook", HOOK_FILE)
hook = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hook)


@pytest.fixture
def repo(tmp_path, monkeypatch):
    """A throwaway git repo with one committed file and one older uncommitted edit."""
    monkeypatch.setattr(hook, "PENDING_DIR", str(tmp_path / "pending"))
    root = tmp_path / "repo"
    root.mkdir()
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    (root / "a.py").write_text("a = 1\n")
    (root / "old.py").write_text("old = 1\n")
    subprocess.run(["git", "-C", str(root), "add", "."], check=True)
    subprocess.run(
        ["git", "-C", str(root), "-c", "user.email=t@t", "-c", "user.name=t"]
        + ["commit", "-qm", "init"],
        check=True,
    )
    (root / "old.py").write_text("old = 2\n")  # the developer's earlier edit
    past = time.time() - 60
    os.utime(root / "old.py", (past, past))
    return root


def bash(event, tool_use_id="toolu_1"):
    return {"hook_event_name": event, "tool_name": "Bash", "tool_use_id": tool_use_id}


def test_only_files_written_during_the_command_count(repo):
    context = {"root": str(repo)}
    hook.track_bash(bash("PreToolUse"), context)
    (repo / "a.py").write_text("a = 2\n")  # what the Bash command does
    (repo / "new.py").write_text("new = 1\n")
    hook.track_bash(bash("PostToolUse"), context)
    assert context["changed_files"] == ["a.py", "new.py"]  # not old.py
    assert os.listdir(hook.PENDING_DIR) == []  # start marker cleaned up


def test_no_start_marker_means_no_changed_files(repo):
    context = {"root": str(repo)}
    hook.track_bash(bash("PostToolUse"), context)
    assert "changed_files" not in context


def test_other_tools_and_unsafe_ids_ignored(repo):
    context = {"root": str(repo)}
    hook.track_bash({**bash("PreToolUse"), "tool_name": "Edit"}, context)
    hook.track_bash(bash("PreToolUse", tool_use_id="../../etc/x"), context)
    assert not os.path.exists(hook.PENDING_DIR)


def test_stale_markers_cleared(repo):
    hook.mark_bash_start("toolu_old")
    path = os.path.join(hook.PENDING_DIR, "toolu_old")
    past = time.time() - hook.STALE_PENDING - 10
    os.utime(path, (past, past))
    hook.clear_stale_pending()
    assert not os.path.exists(path)


def test_failed_bash_still_reports_changes(repo):
    context = {"root": str(repo)}
    hook.track_bash(bash("PreToolUse"), context)
    (repo / "a.py").write_text(
        "a = 3\n"
    )  # edited, then the tests in the command failed
    hook.track_bash(bash("PostToolUseFailure"), context)
    assert context["changed_files"] == ["a.py"]


def test_repo_files_lists_tracked_paths_only(repo):
    (repo / "untracked.py").write_text("x = 1\n")
    assert hook.repo_files(str(repo)) == ["a.py", "old.py"]
    assert hook.repo_files(None) == []
