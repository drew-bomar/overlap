from types import SimpleNamespace

import anthropic
import pytest
from fastapi.testclient import TestClient

from app import ask
from app.config import settings
from app.main import app
from app.realtime import hub
from tests.test_analyst import usage
from tests.test_ingest import setup_org
from tests.test_orgs import register, second_user
from tests.test_overlap import flagged_pair


@pytest.fixture(autouse=True)
def fresh_counters():
    hub._seq.clear()


def tool_call(name, args, call_id="t1"):
    """A response where Claude asks to run one tool."""
    block = SimpleNamespace(type="tool_use", id=call_id, name=name, input=args)
    return SimpleNamespace(content=[block], stop_reason="tool_use")


def final(text):
    """A response where Claude answers."""
    return SimpleNamespace(
        content=[SimpleNamespace(type="text", text=text)], stop_reason="end_turn"
    )


class ScriptedClaude:
    """Stands in for anthropic.Anthropic: replies with the scripted responses in order
    and records each request (with a snapshot of its messages)."""

    def __init__(self, *responses, error=None):
        self.responses, self.error, self.requests = list(responses), error, []

    def __call__(self, **_):
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self.create))
        return self

    def create(self, **request):
        self.requests.append({**request, "messages": list(request["messages"])})
        if self.error:
            raise self.error
        return self.responses.pop(0)


@pytest.fixture
def live(monkeypatch):
    """Live mode with a scripted Claude; returns a function that installs the script."""
    monkeypatch.setattr(settings, "analyst_mode", "live")
    # the flag analyst shares these settings; stop it calling the real API
    monkeypatch.setattr("app.analyst.live_verdict", lambda ctx: None)

    def install(*responses, **kwargs):
        fake = ScriptedClaude(*responses, **kwargs)
        monkeypatch.setattr(ask.anthropic, "Anthropic", fake)
        return fake

    return install


def post(client, question, **extra):
    return client.post("/api/orgs/1/ask", json={"question": question, **extra})


def test_mock_mode_summarizes_the_board(client):
    flagged_pair(client)
    res = post(client, "who is working?")
    assert res.status_code == 200
    out = res.json()
    assert out["answered_by"] == "mock"
    assert "2 open session(s)" in out["answer"]
    assert "[session 1]" in out["answer"] and "[flag 1]" in out["answer"]


def test_live_mode_runs_tools_then_answers(client, engine, live):
    flagged_pair(client)
    fake = live(
        tool_call("list_flags", {}),
        tool_call("file_activity", {"path": "x.py"}, "t2"),
        final("alice and bob both edited x.py [flag 1]."),
    )
    out = post(client, "anything risky?", repo_id=1).json()
    assert out == {
        "answer": "alice and bob both edited x.py [flag 1].",
        "steps": [
            {"tool": "list_flags", "label": "Checked flags"},
            {"tool": "file_activity", "label": "Looked at x.py"},
        ],
        "answered_by": settings.analyst_model,
    }
    first, second, third = fake.requests
    assert first["tools"] == ask.TOOLS
    assert "The person asking is alice" in first["system"]
    assert first["messages"] == [{"role": "user", "content": "anything risky?"}]
    # the tool result is sent back, matched to Claude's call by id
    (result,) = second["messages"][-1]["content"]
    assert result["tool_use_id"] == "t1" and not result["is_error"]
    assert '"flag_id": 1' in result["content"]
    (result,) = third["messages"][-1]["content"]
    assert (
        '"user": "bob"' in result["content"] and '"kind": "edit"' in result["content"]
    )
    # every API call counts against the daily cap (1 was the flag analyst's)
    assert usage(engine) == [1 + 3]


def test_history_is_sent_and_cleaned(client, live):
    setup_org(client)
    fake = live(final("ok"))
    history = [
        {"role": "assistant", "content": "Hi! Ask me anything."},  # dropped: not first
        {"role": "user", "content": "who is on main?"},
        {"role": "assistant", "content": "Nobody."},
    ]
    post(client, "and on feat/x?", history=history)
    assert fake.requests[0]["messages"] == [
        {"role": "user", "content": "who is on main?"},
        {"role": "assistant", "content": "Nobody."},
        {"role": "user", "content": "and on feat/x?"},
    ]


def test_tools_only_see_the_askers_org(client, live):
    flagged_pair(client)
    # carol has her own org; asking about session 1 (alice's org) finds nothing
    carol = TestClient(app)
    register(carol, "carol")
    carol.post("/api/orgs", json={"name": "Carol Co"})
    fake = live(tool_call("get_session", {"session_id": 1}), final("Not found."))
    carol.post("/api/orgs/2/ask", json={"question": "what is session 1 doing?"})
    (result,) = fake.requests[1]["messages"][-1]["content"]
    assert "No session 1 in this organization" in result["content"]


def test_bad_tool_input_is_reported_to_claude(client, live):
    setup_org(client)
    fake = live(tool_call("get_session", {"id": 1}), final("Sorry."))
    assert post(client, "?").json()["answer"] == "Sorry."
    (result,) = fake.requests[1]["messages"][-1]["content"]
    assert result["is_error"]


def test_last_round_must_answer(client, live):
    setup_org(client)
    loop = [tool_call("list_sessions", {}) for _ in range(ask.MAX_ROUNDS - 1)]
    fake = live(*loop, final("Here's what I found."))
    assert post(client, "?").json()["answer"] == "Here's what I found."
    assert [r["tool_choice"]["type"] for r in fake.requests][-2:] == ["auto", "none"]


@pytest.mark.parametrize(
    "script",
    [
        {"error": anthropic.APIConnectionError(request=None)},
        {"responses": [final("x")], "stop_reason": "refusal"},
    ],
)
def test_failures_fall_back_to_mock(client, live, script):
    setup_org(client)
    if "stop_reason" in script:
        response = final("x")
        response.stop_reason = script["stop_reason"]
        live(response)
    else:
        live(error=script["error"])
    out = post(client, "?").json()
    assert out["answered_by"] == "mock"
    assert out["answer"].startswith("I couldn't reach Claude")


def test_daily_cap_falls_back_to_mock(client, live, monkeypatch):
    setup_org(client)
    monkeypatch.setattr(settings, "analyst_daily_cap", 0)
    fake = live(final("x"))
    assert post(client, "?").json()["answered_by"] == "mock"
    assert fake.requests == []


def test_members_only_and_repo_must_belong_to_org(client):
    setup_org(client)
    assert post(second_user(client), "?").status_code == 404
    assert post(client, "?", repo_id=99).status_code == 404
    assert post(client, "").status_code == 422
