"""Stage 2 of the analyst: judge each conflict flag and explain it in plain language.

Stage 1 (app/overlap.py) decides *that* two sessions overlap. This module decides how
much it matters and what the developers should do, then rewrites the flag's severity
and explanation and tells dashboards. It runs after the ingest response has been sent
(a FastAPI background task), so hooks never wait on it.

ANALYST_MODE=mock (default) writes the explanation locally from the same context, for
free. ANALYST_MODE=live sends that context to Claude, at most ANALYST_DAILY_CAP calls a
day; past the cap, or if the call fails, the mock explanation is used instead.
"""

import json
import logging
from datetime import date

import anthropic
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    AgentSession,
    AnalystUsage,
    ConflictFlag,
    SessionEvent,
    Turn,
    User,
)
from app.overlap import EDIT_KINDS, default_title, publish_flags

log = logging.getLogger(__name__)

RECENT_TURNS = 3  # turns of history per side; enough to see where each is heading
MAX_SESSION_FILES = 30


class SideContext(BaseModel):
    """What the analyst knows about one session: who, where, and what they're doing."""

    user_name: str
    branch: str | None
    base_commit: str | None
    status: str  # active / idle / ended
    pushed: bool  # this side already ran `git push` (the flag landed on it)
    recent_turns: list[dict]  # newest first: goal, summary, files edited, still running
    session_files: list[str]  # every file this session has edited


class FlagContext(BaseModel):
    """Everything the analyst is given about one flag. Paths and goals, never code."""

    shared_files: list[str]
    same_branch: bool
    rule_severity: str  # Stage 1's verdict, as a starting point
    a: SideContext
    b: SideContext


class FileNote(BaseModel):
    path: str
    note: str


class Verdict(BaseModel):
    """What the analyst returns: a severity, a short title, an explanation with a next
    step, and a note per shared file."""

    severity: str = Field(pattern="^(low|medium|high)$")
    title: str = Field(min_length=1, max_length=80)
    explanation: str
    file_notes: list[FileNote] = []


def side_context(db: Session, flag: ConflictFlag, session_id: int) -> SideContext:
    """Gather one side's recent turns and edited files from the database."""
    session = db.get(AgentSession, session_id)
    turns = db.scalars(
        select(Turn)
        .where(Turn.session_id == session_id)
        .order_by(Turn.id.desc())
        .limit(RECENT_TURNS)
    ).all()
    recent = []
    for turn in turns:
        files = db.scalars(
            select(SessionEvent.target)
            .where(SessionEvent.turn_id == turn.id, SessionEvent.kind.in_(EDIT_KINDS))
            .distinct()
        ).all()
        recent.append(
            {
                "goal": turn.goal,
                "summary": turn.summary,
                "files_edited": sorted(f for f in files if f),
                "running": turn.ended_at is None,
            }
        )
    session_files = db.scalars(
        select(SessionEvent.target)
        .where(SessionEvent.session_id == session_id, SessionEvent.kind.in_(EDIT_KINDS))
        .distinct()
    ).all()
    return SideContext(
        user_name=db.get(User, session.user_id).display_name,
        branch=session.branch,
        base_commit=(session.base_commit or "")[:10] or None,
        status=session.status,
        pushed=flag.landed_session_id == session_id,
        recent_turns=recent,
        session_files=sorted(f for f in session_files if f)[:MAX_SESSION_FILES],
    )


def flag_context(db: Session, flag: ConflictFlag) -> FlagContext:
    """Build the analyst's input for a flag."""
    a = side_context(db, flag, flag.session_a_id)
    b = side_context(db, flag, flag.session_b_id)
    return FlagContext(
        shared_files=flag.files,
        same_branch=a.branch is not None and a.branch == b.branch,
        rule_severity=flag.severity,
        a=a,
        b=b,
    )


# --- mock mode -------------------------------------------------------------------


def mock_verdict(ctx: FlagContext) -> Verdict:
    """A useful explanation without an API call: who, what, and who should act."""

    def doing(side: SideContext) -> str:
        goal = next((t["goal"] for t in side.recent_turns if t["goal"]), None)
        return f'{side.user_name} ("{goal}")' if goal else side.user_name

    files = ", ".join(ctx.shared_files[:3])
    if len(ctx.shared_files) > 3:
        files += f" and {len(ctx.shared_files) - 3} more"
    where = (
        f"on the same branch ({ctx.a.branch}), so the second push will be rejected"
        if ctx.same_branch
        else f"on {ctx.a.branch} and {ctx.b.branch}, so expect conflicts at merge time"
    )
    if ctx.a.pushed or ctx.b.pushed:
        pushed, waiting = (ctx.a, ctx.b) if ctx.a.pushed else (ctx.b, ctx.a)
        step = f"{pushed.user_name} already pushed: {waiting.user_name} should pull or rebase before continuing."
    else:
        step = "Agree who lands first; the other should rebase onto it before pushing."
    return Verdict(
        severity=ctx.rule_severity,
        title=default_title(ctx.shared_files),
        explanation=f"{doing(ctx.a)} and {doing(ctx.b)} are both editing {files} {where}. {step}",
    )


# --- live mode -------------------------------------------------------------------

SYSTEM_PROMPT = """\
You are the conflict analyst inside Overlap, a coordination board for software teams \
whose developers each work with a coding agent. Overlap has already detected that two \
agent sessions edited at least one of the same files. Your job is to judge how much \
that overlap matters and tell the two developers what to do about it.

You only see metadata: each session's branch, recent turn goals (the developer's \
prompts), the agent's one-line summaries, and which files each turn edited. You never \
see code or diffs, so reason from intent: two goals that change the same behavior \
(for example both rewriting how totals are calculated) are a real conflict, while \
unrelated goals that touch a shared file (one adds a function, the other edits docs \
near the top) usually merge cleanly.

Severity:
- high: the goals change the same behavior or interface, or both sessions are on the \
same branch and still editing shared code. Someone will lose work or hit a painful merge \
unless they coordinate now.
- medium: shared code files with plausibly separate changes; a rebase will likely \
resolve it, but the developers should know about each other.
- low: only docs, notes, tests that each side owns, or changes so different they \
will almost certainly merge without conflict.

The rule-based severity is a starting point; raise or lower it when the goals justify it.

Write the explanation for the two developers: two or three plain sentences, at most \
60 words. Name both people and the shared files that matter, say why their work \
collides (or why it probably doesn't), and end with one concrete next step naming who \
should do it. If one side already pushed, the other side must pull or rebase. Do not \
invent details that the data doesn't show.

Also return:
- title: 2 to 5 words naming the shared area of work, like "Cart quantity handling" \
or "Invoice retry logic". No people's names, no file extensions.
- file_notes: one entry per shared file: what the file is and how the two changes \
touch it, at most 12 words (for example "Cart implementation; both turns change \
quantity handling.")."""

VERDICT_SCHEMA = {
    "type": "object",
    "properties": {
        "severity": {"type": "string", "enum": ["low", "medium", "high"]},
        "title": {"type": "string"},
        "explanation": {"type": "string"},
        "file_notes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "note": {"type": "string"},
                },
                "required": ["path", "note"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["severity", "title", "explanation", "file_notes"],
    "additionalProperties": False,
}


def user_message(ctx: FlagContext) -> str:
    """The per-flag part of the prompt: the context as tagged JSON blocks."""
    return (
        "<overlap>\n"
        + json.dumps(
            {
                "shared_files": ctx.shared_files,
                "same_branch": ctx.same_branch,
                "rule_severity": ctx.rule_severity,
            },
            indent=2,
        )
        + "\n</overlap>\n\n<session_a>\n"
        + ctx.a.model_dump_json(indent=2)
        + "\n</session_a>\n\n<session_b>\n"
        + ctx.b.model_dump_json(indent=2)
        + "\n</session_b>\n\nJudge this overlap."
    )


def claim_live_call(db: Session) -> bool:
    """Count one live call against today's app-wide cap; False once the cap is used up."""
    calls = db.scalar(
        insert(AnalystUsage)
        .values(day=date.today(), calls=1)
        .on_conflict_do_update(
            index_elements=["day"], set_={"calls": AnalystUsage.calls + 1}
        )
        .returning(AnalystUsage.calls)
    )
    db.commit()
    return calls <= settings.analyst_daily_cap


def live_verdict(ctx: FlagContext) -> Verdict | None:
    """Ask Claude for a verdict. None on any failure, so the caller falls back to mock."""
    try:
        client = anthropic.Anthropic(
            api_key=settings.anthropic_api_key or None, max_retries=2
        )
        response = client.beta.messages.create(
            model=settings.analyst_model,
            max_tokens=4000,
            system=SYSTEM_PROMPT,
            messages=[{"role": "user", "content": user_message(ctx)}],
            output_config={
                "effort": "medium",
                "format": {"type": "json_schema", "schema": VERDICT_SCHEMA},
            },
            # if a safety classifier declines, retry on Anthropic's recommended model
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    except anthropic.AnthropicError as err:  # no key, network, 4xx/5xx after retries
        log.warning("analyst call failed: %s", err)
        return None
    if response.stop_reason != "end_turn":  # refusal or max_tokens: no usable JSON
        log.warning("analyst stopped early: %s", response.stop_reason)
        return None
    text = next((b.text for b in response.content if b.type == "text"), "")
    try:
        return Verdict.model_validate_json(text)
    except ValueError:
        log.warning("analyst returned unparseable output: %r", text[:200])
        return None


# --- entry point -----------------------------------------------------------------


def analyze(db: Session, flag: ConflictFlag) -> bool:
    """Judge one flag and store the verdict. Returns True if the flag changed."""
    flag_id = flag.id
    version = (flag.updated_at, list(flag.files), flag.turn_a_id, flag.turn_b_id)
    ctx = flag_context(db, flag)
    verdict, analyst = None, "mock"
    if settings.analyst_mode == "live" and claim_live_call(db):
        verdict = live_verdict(ctx)
        analyst = settings.analyst_model
    if verdict is None:
        verdict, analyst = mock_verdict(ctx), "mock"
    # Lock only while saving; the network call may outlive edits or a dismissal.
    current = db.scalar(
        select(ConflictFlag)
        .where(ConflictFlag.id == flag_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if current is None or current.status == "closed":
        return False
    if (
        current.updated_at,
        current.files,
        current.turn_a_id,
        current.turn_b_id,
    ) != version:
        return False
    # notes only for files actually shared, so a made-up path can't appear
    notes = {n.path: n.note for n in verdict.file_notes if n.path in ctx.shared_files}
    new = (verdict.severity, verdict.title, verdict.explanation, notes, analyst)
    if (
        flag.severity,
        flag.title,
        flag.explanation,
        flag.file_notes,
        flag.analyst,
    ) == new:
        return False
    flag.severity, flag.title, flag.explanation, flag.file_notes, flag.analyst = new
    return True


def analyze_flags(flag_ids: list[int], bind: Engine) -> None:
    """Background task: analyze flags that were just created or gained files.

    Opens its own database session on `bind` (the request's engine) because the
    request's session is closed by now. Skips flags closed in the meantime. Never raises.
    """
    try:
        with Session(bind) as db:
            changed = []
            for flag_id in flag_ids:
                flag = db.get(ConflictFlag, flag_id)
                if flag and flag.status != "closed" and analyze(db, flag):
                    changed.append((flag, False))
                # Release this flag's lock before another potentially slow API call.
                db.commit()
            db.commit()
            publish_flags(db, changed)
    except Exception:
        log.exception("analyst failed for flags %s", flag_ids)
