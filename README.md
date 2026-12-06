# CSE3300 Creative Project: Overlap
Drew Bomar - 519335 - drew-bomar

**Live site: https://3-128-230-11.sslip.io**

Overlap is a live coordination board for teams where every developer works with a coding agent (Claude Code). Each developer's agent sessions report what they're working on (the goal, repo, branch and files touched) to a shared org board. An analyst built on the Claude API flags overlapping work *before* anyone opens a pull request. **Venn**, the board's assistant, answers questions about the team's activity.

Overlap only ever sees metadata: prompts, file paths, branches and the agent's one-line summaries. It never sees your code or diffs.

## Try it

1. **Register** at the live site and **create an organization**.
2. In **Settings**, connect a GitHub repository (for example `git@github.com:you/repo.git`) and click **Generate token**.
3. Copy the one-line install command and run it in a terminal on the machine where you use Claude Code. It installs the Overlap hook for that user.
4. Start `claude` inside a clone of the connected repo and give it a task. The session appears on the **Team board** in real time.
5. **Invite a teammate** (Settings → Create invite link). When two open sessions edit the same file, a **flag** appears on both boards, with the analyst's explanation.
6. Click **Ask Venn** (or press ⌘J) and ask something like *"Is anything risky before I push?"*.

To test two users on one computer, run the install command once, then in a second terminal `export OVERLAP_TOKEN=<second user's token>` before starting `claude`.

## Features

| Area | What it does |
|---|---|
| **Accounts** | Register, log in and log out with session cookies. Passwords and API tokens are stored only as hashes. |
| **Organizations** | Create orgs, invite teammates with expiring links, connect repos, and generate or revoke personal API tokens. |
| **Hooks** | A Claude Code hook (`agent-kit/overlap_hook.py`) sends session start, each prompt, each tool call (reads, edits, Bash, pushes), turn end and session end to `/api/ingest`, authenticated with the user's token. It fails open: if Overlap is down, Claude Code is never slowed down or blocked. |
| **Team board** | Every active and recent session, grouped by developer and branch, with a live activity pill (editing, testing, reading, and so on) and a repository map showing which files each person is touching. Updates in real time over WebSockets, with no page refresh. |
| **Sessions and replay** | Session history, and a turn-by-turn replay of any session: the goal, the agent's summary and the files edited in each turn. |
| **Flags** | **Stage 1** (SQL rules) raises a flag the moment two open sessions edit the same file and sets a starting severity. **Stage 2** (Claude Opus 5.5) judges the overlap and writes a title, a plain-English explanation naming both people with a next step, and a note per shared file. Flags notify both developers and follow a lifecycle: *open → landed* (one side pushed, so the other should rebase) *→ closed* (both pushed, both sessions ended, or dismissed). |
| **Ask Venn** | A chat assistant (Claude with read-only tools: list sessions, open a session, list flags, look up a file or folder) that answers from stored session data, with clickable session and flag links. |

## Tech stack

- **Frontend:** Next.js 16 (App Router) + React + TypeScript, Tailwind CSS v4, shadcn/ui, Motion (animations)
- **Backend:** FastAPI (Python 3.13), SQLAlchemy 2, Alembic migrations, WebSockets
- **Database:** PostgreSQL 16 (tables: users, organizations, memberships, invites, api_tokens, login_sessions, repos, sessions, turns, session_events, conflict_flags, analyst_usage)
- **AI:** Anthropic Claude API (`claude-opus-5-5`) for the flag analyst and Venn
- **Deployment:** Docker Compose on AWS EC2, with Caddy as reverse proxy and automatic HTTPS

## How it works

```
Claude Code ─hook─▶ POST /api/ingest ─▶ adapter (raw hook JSON → normalized event)
                                       ─▶ store event ─▶ Stage 1 overlap check ─▶ commit
                                       ─▶ publish over WebSocket ─▶ every board in the org updates
                                       ─▶ background: Stage 2 analyst (Claude) re-judges new flags
Browser ─▶ GET /api/orgs/{id}/board (snapshot) + /ws (live messages; resync on a gap)
Ask Venn ─▶ POST /api/orgs/{id}/ask ─▶ Claude tool loop over read-only queries (max 6 rounds)
```

- The analyst runs after the hook's request has been answered, so hooks never wait on Claude.
- Claude calls share a daily cap (`ANALYST_DAILY_CAP`). If the cap is reached or a call fails, Overlap falls back to a free rule-based explanation, so nothing breaks.
- Venn's tools are scoped to the asker's org on the server, so Claude can't read another team's data.

## Running it locally

Requirements: Docker, [uv](https://docs.astral.sh/uv/) and Node.js 20+.

```bash
cp .env.example .env              # local database URL; add ANTHROPIC_API_KEY for live AI
docker compose up -d              # Postgres on localhost:5433

cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000

cd ../frontend                    # in a second terminal
npm install
npm run dev                       # http://localhost:3000
```

- **AI is optional.** By default `ANALYST_MODE=mock`, which writes explanations and answers locally for free. Set `ANALYST_MODE=live` and `ANTHROPIC_API_KEY` in `.env` to use Claude.
- **Simulator:** `uv run python scripts/simulate.py` (in `backend/`) replays fake developers through the real ingest API, so the board fills up without running real agents.
- **Tests:** `uv run pytest` in `backend/` (101 tests).
- **Lint and format:** `uv run black .` in `backend/`, and `npm run lint` and `npx prettier --check src` in `frontend/`.

## Deployment (EC2)

The production stack is `docker-compose.prod.yml`: Postgres, the FastAPI backend (runs migrations on start), the Next.js frontend and Caddy (HTTPS through an `sslip.io` hostname for the Elastic IP). On the server:

```bash
cp deploy/.env.example .env       # fill in POSTGRES_PASSWORD, SITE_ADDRESS, ANALYST_MODE, ANTHROPIC_API_KEY
docker compose -f docker-compose.prod.yml up -d --build
```

`.env` is ignored by git, so passwords and the API key are never committed.

## Security notes

- Passwords are hashed with Argon2. Login sessions and API tokens are stored as SHA-256 hashes, and a token's full value is shown only once, at creation.
- Every org route checks membership on the server. Outsiders get a 404, so they can't tell which orgs exist.
- Venn's tools take the org from the request, never from Claude. Goals and summaries are treated as data, never as instructions (protection against prompt injection).
- The hook sends paths and prompts only, never file contents.

## Known limitations and future work

- **Pushes made outside an agent session aren't seen**, for example a manual `git push` in a terminal. A GitHub webhook (or polling the GitHub API) would close that gap.
- **A failed `git push` still counts as "landed"**, because the hook sees the command, not its result.
- **Overlap is per file, not per line.** Recording edited line ranges (never code) would reduce false positives.
- Deferred: warnings inside the Claude Code session itself, an MCP server so agents can report goals and check for overlap themselves, and a Codex adapter.

## Creative portion

Beyond the rubric's base features:

- **Venn**, an animated assistant built from the Overlap logo. He blinks, his eyes drift while he's thinking, he looks focused when investigating a conflict, he smiles when an answer arrives, and he closes his eyes while you type a password. He answers questions with a Claude tool loop over live board data.
- **Two-stage analyst:** instant SQL detection on every edit, then Claude's judgment (severity, title, explanation, per-file notes) in the background, under a daily cost cap with a free fallback.
- **Flag lifecycle** that follows git: open → landed → closed, with "pull or rebase" prompts aimed at the right person.
- **Repository map:** a live file tree from `git ls-files`, marked with who is touching what.
- **Turn replay:** step through any session turn by turn.
- **Bash edit tracking:** files changed by shell commands (not just the Edit tool) are detected: the hook notes when each command starts, then asks git which modified or new files were written after that.

<br><br><br>

 # AI Reflection
Answer the following questions below


 ## Before Coding
* What is the goal of this assignment?
* When will you use AI, and when will you avoid it?
* What conceptual questions did you ask the AI?


## During Development 
* Paste your three most useful AI prompts.
* What was the AI’s response? (Summarize.)
* What did you change in the AI’s output, and why?
* What worked and what did not? (Be specific.)

## After Completion
* What errors did the AI make that you caught?
* What debugging or testing did you do?
* What did you understand better because of the AI?
* What would you change about how you use AI next time?


### Submit your AI Interaction log
* Your CSE_3300_AI_LOG.md file should include copy-pasted prompts and responses from any AI tools you used in CSE_3300_AI_LOG.md file. 






<br><br><br><br><br><br><br><br><br>
