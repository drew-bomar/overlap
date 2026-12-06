from app.adapters.claude_code import normalize

ROOT = "/Users/drew/clones/overlap-demo"
BASE = {"session_id": "sess-1", "prompt_id": "p-7", "cwd": ROOT}


def event(hook, **fields):
    return {**BASE, "hook_event_name": hook, **fields}


def tool(name, tool_input, hook="PostToolUse"):
    return event(hook, tool_name=name, tool_input=tool_input, tool_use_id="tu-1")


def test_session_start():
    e = normalize(event("SessionStart", source="startup"), ROOT)
    assert e.event_type == "session_start" and e.external_session_id == "sess-1"


def test_prompt_becomes_goal():
    prompt = "Rename charge() to create_charge()\nand update callers"
    e = normalize(event("UserPromptSubmit", prompt=prompt), ROOT)
    assert e.event_type == "prompt"
    assert e.goal == "Rename charge() to create_charge() and update callers"
    assert e.turn_external_id == "p-7"


def test_long_prompt_is_cut_at_a_word():
    e = normalize(event("UserPromptSubmit", prompt="word " * 100), ROOT)
    assert len(e.goal) <= 300 and e.goal.endswith("word…")
    e = normalize(event("UserPromptSubmit", prompt="x" * 500), ROOT)
    assert len(e.goal) == 300  # no spaces: hard cut


def test_edit_path_made_repo_relative():
    e = normalize(tool("Edit", {"file_path": f"{ROOT}/billing/charge.py"}), ROOT)
    assert (e.event_type, e.kind, e.target) == ("tool_use", "edit", "billing/charge.py")
    assert e.tool_use_id == "tu-1"


def test_file_outside_repo_has_no_target():
    e = normalize(tool("Read", {"file_path": "/Users/drew/.zshrc"}), ROOT)
    assert e.kind == "read" and e.target is None


def test_bash_and_push():
    e = normalize(tool("Bash", {"command": "pytest -q"}), ROOT)
    assert (e.kind, e.target) == ("bash", "pytest -q")
    e = normalize(tool("Bash", {"command": "git push origin feat/refunds"}), ROOT)
    assert e.kind == "push"


def test_search_and_unknown_tools():
    assert normalize(tool("Grep", {"pattern": "def charge"}), ROOT).kind == "search"
    e = normalize(tool("mcp__overlap__report_goal", {"goal": "x"}), ROOT)
    assert e.kind == "other" and e.target is None


def test_pre_tool_use():
    e = normalize(tool("Edit", {"file_path": f"{ROOT}/a.py"}, "PreToolUse"), ROOT)
    assert e.event_type == "pre_tool"


def test_stop_summary_and_session_end():
    e = normalize(
        event("Stop", last_assistant_message="Renamed charge().\nAll green."), ROOT
    )
    assert (e.event_type, e.summary) == ("stop", "Renamed charge().")
    assert (
        normalize(event("SessionEnd", reason="other"), ROOT).event_type == "session_end"
    )


def test_ignores_garbage():
    assert normalize({"hook_event_name": "Stop"}, ROOT) is None  # no session_id
    assert normalize(event("SomeFutureHook"), ROOT) is None


def test_long_command_is_cut():
    e = normalize(tool("Bash", {"command": "echo " + "y" * 1000}), ROOT)
    assert len(e.target) == 200


def test_heredoc_code_not_stored():
    command = "python3 - <<'EOF'\nopen('shop/billing.py', 'w').write(secret)\nEOF"
    e = normalize(tool("Bash", {"command": command}), ROOT)
    assert e.target == "python3 - <<'EOF'"


def test_failure_events_still_count():
    e = normalize(tool("Bash", {"command": "pytest"}, hook="PostToolUseFailure"), ROOT)
    assert (e.event_type, e.kind) == ("tool_use", "bash")
    e = normalize(event("StopFailure"), ROOT)
    assert e.event_type == "stop"
