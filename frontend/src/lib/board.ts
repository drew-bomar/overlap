// Shapes sent by the backend (app/board.py) and small helpers for showing them.

export type FileTouch = { path: string; edits: number; last_at: string };

export type TurnInfo = {
  id: number;
  goal: string | null;
  summary: string | null;
  started_at: string;
  ended_at: string | null;
  files: FileTouch[];
};

export type Activity =
  | "editing"
  | "testing"
  | "running"
  | "reading"
  | "pushing"
  | "thinking"
  | "idle"
  | "ended";

export type SessionCard = {
  id: number;
  user_id: number;
  user_name: string;
  repo_id: number;
  repo: string;
  agent_kind: string;
  branch: string | null;
  base_commit: string | null;
  status: "active" | "idle" | "ended";
  activity: Activity;
  started_at: string;
  last_event_at: string;
  turn_count: number;
  turns: TurnInfo[]; // newest first
  files: FileTouch[];
};

export type EventInfo = {
  id: number;
  session_id: number;
  turn_id: number | null;
  kind: string | null;
  target: string | null;
  created_at: string;
};

export type Severity = "low" | "medium" | "high";

export type FlagSide = {
  session_id: number;
  user_id: number;
  user_name: string;
  branch: string | null;
  turn_id: number;
  goal: string | null;
  summary: string | null; // the agent's one-line summary, once the turn finished
};

export type FlagInfo = {
  id: number;
  repo_id: number;
  severity: Severity;
  status: "open" | "landed" | "closed";
  closed_reason: "dismissed" | "pushed" | "ended" | null;
  title: string;
  files: string[];
  file_notes: Record<string, string>; // path -> the analyst's note (may be missing)
  explanation: string;
  sides: [FlagSide, FlagSide];
  landed_session_id: number | null; // the side that pushed first
  analyst: string; // "rules", "mock", or the Claude model id that wrote the explanation
  created_at: string;
  updated_at: string;
};

export type BoardMessage = { seq: number; org_id: number } & (
  | { type: "session.updated"; data: SessionCard }
  | { type: "event.created"; data: EventInfo }
  | { type: "repo.files"; data: { repo_id: number } }
  | { type: "repos.updated"; data: { repo_id: number } }
  | { type: "flag.created" | "flag.updated"; data: FlagInfo }
);

export type BoardSnapshot = {
  seq: number;
  sessions: SessionCard[];
  flags: FlagInfo[];
};

export const SEVERITY_RANK: Record<Severity, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

export function involves(flag: FlagInfo, userId: number | undefined): boolean {
  return flag.sides.some((s) => s.user_id === userId);
}
export type RepoFiles = {
  repo_id: number;
  files: string[];
  updated_at: string | null;
};

export const ACTIVITY_LABEL: Record<Activity, string> = {
  editing: "Editing",
  testing: "Testing",
  running: "Running",
  reading: "Reading",
  pushing: "Pushing",
  thinking: "Thinking",
  idle: "Idle",
  ended: "Ended",
};

// The current turn is live while the session is open and the turn hasn't stopped.
export function isLiveTurn(session: SessionCard, turn: TurnInfo): boolean {
  return (
    session.status !== "ended" &&
    turn.ended_at === null &&
    session.turns[0]?.id === turn.id
  );
}

export function isOpen(session: SessionCard): boolean {
  return session.status !== "ended";
}

// "github.com/drew/overlap-demo" -> "overlap-demo"
export function repoName(remote: string): string {
  return remote.split("/").pop() || remote;
}

export function timeAgo(iso: string, now: number = Date.now()): string {
  const seconds = Math.max(
    0,
    Math.round((now - new Date(iso).getTime()) / 1000),
  );
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function goalOf(session: SessionCard): string {
  const turn = session.turns[0];
  if (!turn) return "Starting session";
  return turn.goal || turn.summary || "Untitled turn";
}

// Once a flag lands, the side that hasn't pushed yet has to pull or rebase.
export function landedSides(
  flag: FlagInfo,
): { pushed: FlagSide; waiting: FlagSide } | null {
  if (flag.status !== "landed" || flag.landed_session_id === null) return null;
  const [a, b] = flag.sides;
  return a.session_id === flag.landed_session_id
    ? { pushed: a, waiting: b }
    : { pushed: b, waiting: a };
}

// "claude-opus-5-5" -> "Claude Opus 5.5"; rules/mock get plain labels
export function analystLabel(analyst: string): string {
  if (analyst === "rules") return "Rule-based · analyzing…";
  if (analyst === "mock") return "Mock analyst";
  return analyst
    .replace(/-(\d+)-(\d+)$/, " $1.$2")
    .split(/[-\s]/)
    .map((w) => (/^\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}
