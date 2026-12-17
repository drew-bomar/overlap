# CSE3300 Creative Project: Overlap
Drew Bomar - 519335 - drew-bomar

**Live site: https://overlap.drewbomar.com/**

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
 To build a full stack web app of my own design from scratch and deploy it. For me that was Overlap, a live board for teams using coding agents that shows what every teammate's agent is working on and flags when two agents are editing the same files before it turns into a merge conflict. I also wanted to use the project to learn how to actually build and direct an agent based product, since the whole thing is about coding agents and it also calls Claude itself for the flag analyst and Ask Venn.
* When will you use AI, and when will you avoid it?
 I set a split at the start. For the backend I wanted to understand everything, so for the first instance of each pattern (models, routes, schemas, the adapter) I typed the code myself from Claude's explanation, and later on when I was short on time Claude wrote the backend but had to explain every design decision before I accepted it, plus every function had to have a 1-2 sentence docstring. For the frontend I chose not to learn it in depth, so Claude wrote almost all of it from mockups I made and I reviewed and tested it. For deployment Claude wrote the Docker and Caddy config but I ran every server command myself so I would understand the deploy. I avoided letting it make the product decisions, those were mine.
* What conceptual questions did you ask the AI?
 A lot of system design questions. I started with a "grill me" interview where Claude asked around 30 design questions and my answers became PLAN.md. After that I asked things like what exactly a "turn" should mean (one prompt and the work it caused vs a bigger working segment), how the hook events flow from Claude Code into the backend, how the websocket hub uses sequence numbers to resync after a disconnect, how the flag lifecycle works (open, landed, closed), how the analyst gets called and what context it sees, and how the Ask Venn tool loop works, like how many rounds it gets, how many tool calls per round, and where the chat history comes from.


## During Development 
* Paste your three most useful AI prompts.
 1. "Hey Claude I want to begin the setup for my final creative project for my rapid prototyping class... We can start by creating a plan, and when doing this I want you to use the grill-me skill which should now be installed for you, this will allow us to sync up and hammer down some of my vision for this product."
 2. "ok I'm not entirely sold on this fix as it seems like kind of a bandaid fix that might run into more issues later on. Is there any other way we can determine files the agent is actively working on or editing, because this could then be the case that some files the developer is editing seperate from the agent session would then be brought into the agent's turn as fiels they are editing correct?"
 3. "ok I'm not seeing much in from the queries, its all 0 rows is there a way you can check on the server?"
* What was the AI’s response? (Summarize.)
 1. It ran a design interview in rounds of numbered questions with a recommendation for each one (scope, provider agnostic events, how to define overlap, deployment, budget), and once I answered everything it wrote PLAN.md broken into phases, which we kept updating the whole project.
 2. It agreed my concern was real since asking git "what's different in the repo" would pull in my own edits too. It laid out six other options with the tradeoffs and recommended checking which files changed while that specific Bash command was running, tied to that one tool call, which is the design we ended up using.
 3. It did read only checks on the server and found the hook was working fine, the problem was that the demo repo was never connected to my org, so the backend was dropping the events on purpose because Overlap doesn't store work from repos the team hasn't opted into. I connected the repo in settings and the board started filling up.
* What did you change in the AI’s output, and why?
 The biggest one was the Bash edit detection, I rejected the first fix and pushed for the better design. In planning I changed a few of its recommendations, like I didn't want merge verification in the rubric and I added that a flag should close when the work gets pushed to main even if the session is still open. We also planned on Haiku for the analyst but switched to Opus for better verdicts and kept costs down with a daily cap and a mock mode instead. For the frontend I made the mockups and handoffs for the Flags page, Settings, the login pages, and the Venn mascot, and sent back changes when things didn't match, like the Venn logo being inconsistent between mockups. I also cut some features with Claude to make the deadline but had them saved in PLAN.md as future work.
* What worked and what did not? (Be specific.)
 What worked was the event pipeline, live board, flags, and analyst all working end to end with real Claude Code sessions, and the live analyst giving real verdicts with titles and notes per file. Deploying early to EC2 also helped a lot since I found problems before the deadline. What didn't work at first was my first .env setup on EC2, I edited the sed command by hand and it broke the template file so every copy came back broken until we restored it with git. Also my first two user test ran both terminals as the same user, so no flag showed up until I used two different accounts, and the mock analyst cut goals off mid word until we fixed it.

## After Completion
* What errors did the AI make that you caught?
 At the very start it answered all of its own grill me questions instead of asking me, so I stopped it and ran the skill myself. Its first fix for Bash edits would have pulled my own edits outside the agent into the agent's turn, which I caught and pushed back on. The mock analyst cut goals off in the middle of a word ("take an optional l"). And at the end I had a second agent (Codex) do an outside debugging pass, and it found real bugs in code Claude had written, like a login redirect that could be tricked into going to another site, race conditions when two sessions edit the same file at the same time, stale requests when switching repos, and the repo disconnect confirmation saying history would be kept when it actually gets deleted. That showed me having one agent check another agent's work is worth it.
* What debugging or testing did you do?
 The backend has a pytest suite (101 tests from Claude, and Codex brought it to 120 with regression tests) and I ran black, typescript, eslint, and prettier checks before committing. I tested the real flow a lot by running two Claude Code sessions as different users on a demo repo and watching flags appear, land, and close, and used the simulator for fake activity. On the server I checked the logs and database when things looked empty. Claude also checked every page at phone widths (320 and 390px) for horizontal scrolling, and I ran the pages through the W3C HTML validator.
* What did you understand better because of the AI?
 I understand the system design side way better now, especially how to filter cheaply first and then only call the LLM when it matters (the SQL overlap check before the analyst), how hooks turn an agent's actions into events, and how websockets with sequence numbers keep a live board in sync. I also understand how an agent tool loop actually works, the model never runs my code, it asks for a tool, my backend runs it scoped to the user's org, and sends the result back for the next round. And I learned a lot about deploying with Docker Compose and Caddy on EC2.
* What would you change about how you use AI next time?
 I would type more of the backend myself later in the project, once we got pressed for time I had Claude write more of it and only explain it, which goes against how I started. I would also bring in a second agent to review earlier instead of only at the end since it caught bugs that had been there for days. And I would keep doing what worked, which was planning everything up front with the interview, deploying early, and making mockups and handoffs so the frontend matched what I actually wanted.


### Submit your AI Interaction log
* Your CSE_3300_AI_LOG.md file should include copy-pasted prompts and responses from any AI tools you used in CSE_3300_AI_LOG.md file. 






<br><br><br><br><br><br><br><br><br>
