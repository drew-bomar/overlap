# Overlap — Build Plan

Coordination board for teams using coding agents. Agent sessions report what they're doing; an analyst flags conflicts before anyone opens a PR.

**Due:** Mon Dec 7, 2026 · **Solo** · Rubric approved 11/18 (see `rubric.md`)

---

## Status

- **Current phase:** 3 — Ingest + agent kit (Phases 1–2 complete)
- **Last updated:** 2026-12-03
- **Open decision:** visualization component (being explored in a separate session; backend data contract supports all candidate designs)
- **Env notes:** Postgres.app already listens on 5432 → Docker Postgres uses **5433**. `uv` installed, Docker Desktop must be running.

---

## Architecture

```
 developer machine(s)                          EC2 (Docker Compose)
 ┌──────────────────────────┐                 ┌───────────────────────────────────┐
 │ Claude Code / Codex      │                 │ Caddy (HTTPS, sslip.io + EIP)     │
 │  ├─ hook script ─────────┼── HTTPS POST ──▶│  ├─ /api/*, /ws → FastAPI         │
 │  │  (stdlib py, 2s,      │                 │  │    ├─ ingest + normalizer      │
 │  │   never fails turn)   │◀─ warnings ─────┤  │    ├─ analyst (SQL → Haiku)    │
 │  └─ Overlap MCP server ──┼── report_goal ─▶│  │    ├─ chat agent (tool loop)   │
 │      check_overlap       │                 │  │    └─ publish() → WebSockets   │
 └──────────────────────────┘                 │  ├─ /* → Next.js dashboard        │
                                              │  └─ Postgres                      │
 browser ── cookie ── /api, /ws ─────────────▶└───────────────────────────────────┘
```

### Key decisions (from 11/19 design session)

| Area | Decision | Why |
|---|---|---|
| Repo layout | Monorepo: `backend/`, `frontend/`, `agent-kit/`, `docker-compose.yml`; separate `overlap-demo` GitHub repo | One place for the TA; demo repo needs its own remote |
| Backend | FastAPI, Python 3.12 via `uv`, SQLAlchemy 2 + Alembic, Black | |
| Frontend | Next.js App Router, TypeScript, Tailwind, ESLint + Prettier; `/api/*` rewritten to FastAPI | Same-origin → simple cookies |
| Auth | FastAPI-owned: argon2 passwords, httpOnly session cookie, hashed API tokens. GitHub OAuth later (Authlib) | FastAPI is the hub (hooks, MCP, WS, analyst all hit it) |
| Events | Provider-agnostic normalized shape; adapters per agent (`agent_kind`) | Codex later without schema changes |
| Capture | Every tool use: `kind` (read/edit/write/bash/push) + `target`; repo-relative paths; branch + base commit. Bash edits caught by a per-call before/after mtime window (no agent nudging — Overlap observes, never steers). Bash reads not captured | Reads are early signal; agents often edit via Bash in auto mode |
| Repo identity | Normalized git remote URL; org must **connect** repo first; unconnected → dropped | Cross-machine identity + privacy |
| Grouping | session → **task** → **turn** → events. Turn = one prompt + the work it caused (hook boundaries, keyed by `prompt_id`). Task = consecutive turns with one goal, declared by the agent via MCP `report_goal` (Phase 5); no report → each turn is its own task | Turns are exact and free; tasks are the semantic card the UI shows |
| Session status | active (in turn) · idle (after Stop) · ended (SessionEnd or 1h inactivity) | Stop fires every turn, not at exit |
| Goal | Agent self-reports via MCP `report_goal`; fallback = first ~100 chars of prompt | Zero board-side tokens |
| Analyst | Stage 1 SQL overlap per event (edits/writes conflict; reads = potential). Stage 2 Haiku judges at turn end | Cheap, explainable, ~1 call per turn |
| Flags | Reference two **turns** + overlapping files; severity low/med/high; one open flag per session pair | Red-link UI between specific steps; no spam |
| Flag lifecycle | open → **landed** (one side pushed → other side told to rebase) → closed (dismiss / session ends / both pushed) | Push makes a conflict real for the other side |
| Notify | In-session warning via PreToolUse/UserPromptSubmit (primary) + dashboard alerts (targeted + team-wide) | Dev hears about it before pushing |
| Warnings | Warn, never block; failures fail open | Overlap can never hurt dev experience |
| Chat agent | Tool-use loop over DB query tools | Tokens scale with question, not org size |
| Budget | `ANALYST_MODE=mock` (default, no API calls) / `live` (`ANALYST_MODEL`, default Claude Opus 5.5); `ANALYST_DAILY_CAP` live calls/day in DB, mock past it | ~2¢ per live call |
| Real-time | One WS channel per org; typed messages; per-org sequence numbers + resync from DB; single `publish()` choke point | Reconnect safety; Redis swap-in later for scale |
| Invites | Expiring, reusable join links | No email service |
| Deploy | EC2 early (end of week 1); Docker Compose + Caddy; Elastic IP + `sslip.io`; personal domain later. No Kubernetes | One box, three containers |

### Normalized event (data contract)

```json
{
  "session_id": "abc", "agent_kind": "claude_code",
  "repo_remote": "github.com/drewbomar/overlap-demo",
  "branch": "feat/refunds", "base_commit": "9f1c…",
  "event_type": "tool_use", "kind": "edit", "target": "billing/charge.py",
  "turn_id": "t-12", "ts": "2026-11-21T15:04:05Z"
}
```

WebSocket messages (`/ws?org_id=N`, login cookie): `session.updated` (the whole session card, replaces the browser's copy; covers turn and status changes), `event.created` (one stored tool event, for activity feeds), later `flag.created` / `flag.updated` — each `{seq, org_id, type, data}`. Snapshot: `GET /api/orgs/{id}/board` returns `{seq, sessions}`; a seq gap or reconnect reloads it.

### Tables

`users`, `organizations`, `memberships`, `login_sessions`, `api_tokens` (user + org), `invites`, `repos`, `sessions`, `turns` (external_id = prompt_id, summary), `session_events` (tool_use_id), `tasks` (Phase 5), `conflict_flags`, `analyst_usage` (app-wide daily cap).

---

## Phases

Legend: **[D]** Drew types (full code given in chat with explanations) · **[C]** Claude writes (shown first)

### Phase 1 — Skeleton + local infra · Nov 21–22
- [x] [C] Folder skeleton, `.gitignore`, `.env.example`
- [x] [C] `docker-compose.yml` with Postgres (host port 5433)
- [x] [C] `backend/` uv project, FastAPI app with `/api/health`, settings from env
- [x] [D] First SQLAlchemy model (`User`) + DB session wiring
- [x] [C] Alembic init + first migration
- [x] [C] `frontend/` Next.js init, `/api` rewrite, ESLint + Prettier; Black for backend

### Phase 2 — Data model + accounts · Nov 22–24
- [x] [C] Remaining models + migrations (FKs, indexes)
- [x] [C] Auth: register / login / logout, session cookie, argon2
- [x] [C] Orgs, invite links, API token generation (hashed), connect repo
- [x] [C] Minimal pages: login, register, org settings, join link

### Phase 3 — Ingest + agent kit · Nov 24–28 (Thanksgiving Nov 26)
- [x] [D] Ingest endpoint + Claude Code → normalized adapter
- [x] [D] Hook script (stdlib, Python 3.8+, fail-open, trims file contents)
- [x] [C] One-line installer: org page shows `curl <host>/api/agent-kit/install.py | python3 - --url … --token …`; user-level hooks in `~/.claude/settings.json`, `--uninstall`
- [x] [C] Session status / turn bookkeeping, 1h inactivity sweeper (`app/sweeper.py`, background task every 5 min)
- [x] [C] Simulator script (`backend/scripts/simulate.py`: Sim Team org, 1–5 fake devs, overlapping scenarios)
- [x] [C] Create `overlap-demo` repo (local at `../overlap-demo`, origin `drew-bomar/overlap-demo`; GitHub repo not created yet)
- [x] [C] Bash edits: hook brackets each Bash call (Pre saves start time, Post/PostToolUseFailure reports files git lists as dirty with mtime ≥ start) → server stores them as `edit` events; Bash target = first line only
- [x] [C] **Deploy to EC2**: Compose, Caddy, Elastic IP, sslip.io; hooks tested against it

### Phase 4 — Real-time dashboard (baseline) · Nov 28–30
- [x] [D] `publish()` + WebSocket endpoint + seq resync (board snapshot endpoint, sweeper publishes ended sessions)
- [x] [D] Team board (devs + turns panel, repository map from `git ls-files` sent at SessionStart), Sessions list, Turn replay; shadcn/ui + Motion + Sonner

### Phase 5 — Analyst + flags · Dec 3–5
- [x] [D] Stage 1 SQL overlap: one flag per session pair, severity rules (`app/overlap.py`)
- [x] [C] Flag lifecycle: open → landed (one side pushed) → closed (other side pushed / both ended / dismissed); sweeper closes stragglers
- [x] [C] Flags UI + dashboard alerts (targeted + team-wide toasts, header badge, map markers)
- [x] [D] Stage 2 analyst (`app/analyst.py`): background task after ingest; mock by default, live Claude (Opus 5.5, configurable) with structured output, server-side fallback, daily cap in `analyst_usage`

#### Deferred from Phase 5 (Dec 3: cut for time; revisit after submission)
Each needs agent-side changes; warnings also risk breaking "observe, never steer".
- [ ] [D] In-session warnings (PreToolUse / UserPromptSubmit output)
- [ ] [D] MCP server: `report_goal`, `check_overlap`
- [ ] [C] `tasks` table + `turns.task_id`; nudges so agents call `report_goal` (tool description, SessionStart context, PreToolUse reminder when missing)
- [ ] Line-level overlap: hook records edited line ranges (Edit tool old/new strings, `git diff -U0` hunks for Bash edits), never code

### Phase 6 — Ask Venn + visualization (creative) · Dec 5
- [x] [C] Ask Venn (was Ask Overlap): `POST /api/orgs/{id}/ask`, Claude tool loop (list_sessions, get_session, list_flags, file_activity) scoped to the asker's org/repo, shares the analyst's daily cap, mock fallback
- [x] [C] Ask panel (⌘J), assistant named Venn (animated mascot: blink, think, focus, happy): suggestions, tool-step chips, `[session N]` / `[flag N]` links
- [x] [C] Agent visualization: team board + repo map (Phase 4)
- [ ] Stretch: stream tool steps live (SSE)

### Phase 7 — Polish · Dec 4–6
- [ ] [C] Responsive layout, animations for new sessions/flags
- [ ] Redesign the Flags page (Dec 4: works, but the layout doesn't feel right yet)
- [ ] [C] HTML validator pass, lint/format pass
- [ ] Demo rehearsal: 2–3 real sessions (+ TA's session) on `overlap-demo`

### Dec 6–7 — Buffer + submission
- [ ] README (name/ID), AI reflection
- [x] `CSE_3300_AI_LOG.md` through Dec 5 save point; append the rest at the end

### Stretch (week 2+, in order)
1. Repo file tree + contents via read-only GitHub token (stored encrypted)
2. Detect pushes made outside the agent
3. "Connect GitHub" OAuth (Authlib)
4. Codex adapter
5. One-line CLI install
