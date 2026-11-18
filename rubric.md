# CSE 3300 Creative Project Rubric — Overlap (working title)

**Overlap** is a coordination platform for teams using coding agents. Each developer's Claude Code sessions automatically report what they are working on (goal, branch, files and APIs touched) to a shared org view. An analyst agent built on the Claude API reads activity across the whole team and flags likely conflicts between sessions *before* anyone opens a pull request.

**New technologies learned:** Next.js + React with TypeScript (frontend), FastAPI (backend), PostgreSQL (database), WebSockets (real-time updates), Claude Code hooks + the Anthropic Claude API (agent integration).

---

## Rubric turned in on time (5 points)
- 5 — Rubric committed to the CP GitHub repository and approved by a TA by end of class Wednesday, November 18

## Languages / Frameworks used (30 points)
- 10 — Learned/used **Next.js (React) with TypeScript** for the frontend
- 10 — Learned/used **FastAPI** (Python) for the backend REST API and WebSocket server
- 5 — Learned/used **PostgreSQL** as the database
- 5 — Learned/used **Claude Code hooks and the Anthropic Claude API** to collect session activity and power the analyst agent

## Functionality (45 points)
- 5 — Users can register, log in, and log out
- 5 — Logged-in users can create an organization, invite teammates, and generate a personal API token used to connect their Claude Code sessions
- 8 — Claude Code hooks (on session start, after file edits, and on session stop) automatically send session events (stated goal, repo, branch, files touched) to the backend ingest API, authenticated with the user's API token
- 7 — Org dashboard shows all active and recent sessions, grouped by developer and branch, with files touched; it updates in real time over WebSockets without a page refresh
- 10 — Analyst agent (Claude API) reviews active sessions and creates conflict flags. Each flag names the two sessions, the overlapping files or APIs, a severity level, and a plain-English explanation. Flags appear on the dashboard and notify both affected developers
- 5 — Users can chat with the analyst agent about current org activity (e.g., "Who is working on the billing module right now?"), and it answers from stored session data
- 5 — Database contains Users, Organizations, Memberships, Sessions, Session Events, and Conflict Flags tables, with appropriate column types, foreign keys, and indexes to support the features above

## Best Practices (5 points)
- 3 — Code is readable and well formatted (ESLint + Prettier for TypeScript, Black for Python); API tokens are stored hashed, never in plain text
- 2 — All pages pass the HTML validator

## Styling (5 points)
- 3 — Responsive layout that works on desktop and mobile
- 2 — Animations for real-time updates (new sessions, new conflict flags) using CSS transitions or Framer Motion

## Creative Portion (10 points)
Planned direction (details to be finalized during development):
- **Conflict verification:** when the analyst flags two sessions on the same repo, the platform merges both branches in a temporary workspace, runs each side's tests against the combined code, and attaches pass/fail results to the flag, turning a predicted conflict into a confirmed one

---

**Total: 100 points**
