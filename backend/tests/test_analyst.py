import json
from types import SimpleNamespace

import anthropic
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import analyst
from app.config import settings
from app.models import AnalystUsage, ConflictFlag
from app.realtime import hub
from tests.test_ingest import db_rows
from tests.test_overlap import flagged_pair


def usage(engine):
    """Live-call counts recorded per day."""
    with Session(engine) as db:
        return list(db.scalars(select(AnalystUsage.calls)))


@pytest.fixture(autouse=True)
def fresh_counters():
    hub._seq.clear()


class FakeClaude:
    """Stands in for anthropic.Anthropic: records the request, returns a canned reply."""

    calls = []

    def __init__(self, reply=None, stop_reason="end_turn", error=None):
        self.reply, self.stop_reason, self.error = reply, stop_reason, error

    def __call__(self, **_):
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self.create))
        return self

    def create(self, **request):
        FakeClaude.calls.append(request)
        if self.error:
            raise self.error
        text = SimpleNamespace(type="text", text=json.dumps(self.reply))
        return SimpleNamespace(content=[text], stop_reason=self.stop_reason)


@pytest.fixture
def live(monkeypatch):
    """Switch the analyst to live mode; returns a function that installs a fake Claude."""
    FakeClaude.calls = []
    monkeypatch.setattr(settings, "analyst_mode", "live")

    def install(**kwargs):
        monkeypatch.setattr(analyst.anthropic, "Anthropic", FakeClaude(**kwargs))

    return install


def test_mock_mode_explains_after_detection(client, engine):
    flagged_pair(client)
    (flag,) = db_rows(engine, ConflictFlag)
    assert flag.analyst == "mock"
    assert flag.title == "Overlap in x.py"
    assert flag.explanation.startswith(
        'alice ("A") and bob ("B") are both editing x.py'
    )
    assert "rebase" in flag.explanation
    assert usage(engine) == []  # mock never counts against the cap


def test_live_mode_uses_claudes_verdict(client, engine, live):
    live(
        reply={
            "severity": "high",
            "title": "Totals calculation",
            "explanation": "Both rewrite totals. Alice lands first.",
            "file_notes": [
                {"path": "x.py", "note": "Totals; both change it."},
                {"path": "made_up.py", "note": "not shared, dropped"},
            ],
        }
    )
    flagged_pair(client)
    (flag,) = db_rows(engine, ConflictFlag)
    assert (flag.severity, flag.analyst) == ("high", settings.analyst_model)
    assert flag.explanation == "Both rewrite totals. Alice lands first."
    assert flag.title == "Totals calculation"
    assert flag.file_notes == {"x.py": "Totals; both change it."}

    (request,) = FakeClaude.calls
    assert request["model"] == settings.analyst_model
    assert request["system"] == analyst.SYSTEM_PROMPT
    assert request["output_config"]["format"]["schema"] == analyst.VERDICT_SCHEMA
    prompt = request["messages"][0]["content"]
    assert '"shared_files": [\n    "x.py"\n  ]' in prompt
    assert '"user_name": "alice"' in prompt and '"goal": "B"' in prompt
    assert usage(engine) == [1]


@pytest.mark.parametrize(
    "fake",
    [
        {"error": anthropic.APIConnectionError(request=None)},
        {
            "reply": {"severity": "high", "title": "t", "explanation": "x"},
            "stop_reason": "refusal",
        },
        {
            "reply": {"severity": "extreme", "title": "t", "explanation": "x"}
        },  # fails validation
    ],
)
def test_live_failures_fall_back_to_mock(client, engine, live, fake):
    live(**fake)
    flagged_pair(client)
    (flag,) = db_rows(engine, ConflictFlag)
    assert flag.analyst == "mock"
    assert flag.severity == "medium"  # Stage 1's rule severity kept


def test_daily_cap_switches_to_mock(client, engine, live, monkeypatch):
    monkeypatch.setattr(settings, "analyst_daily_cap", 0)
    live(reply={"severity": "high", "title": "t", "explanation": "x"})
    flagged_pair(client)
    assert FakeClaude.calls == []
    assert db_rows(engine, ConflictFlag)[0].analyst == "mock"


def test_verdict_is_published(client, live):
    from tests.test_overlap import edit_file, join_bob, start
    from tests.test_ingest import setup_org

    live(reply={"severity": "low", "title": "Docs", "explanation": "Docs only."})
    alice = setup_org(client)
    bob_client, bob = join_bob(client)
    a_git = start(client, alice, "A")
    b_git = start(bob_client, bob, "B")
    edit_file(client, alice, a_git, "x.py", "a1")
    with client.websocket_connect("/ws?org_id=1") as ws:
        edit_file(bob_client, bob, b_git, "x.py", "b1")
        messages = [ws.receive_json() for _ in range(4)]
    created, updated = messages[2], messages[3]
    assert (created["type"], created["data"]["analyst"]) == ("flag.created", "rules")
    assert updated["type"] == "flag.updated"
    assert updated["data"]["explanation"] == "Docs only."
    assert updated["data"]["severity"] == "low"
