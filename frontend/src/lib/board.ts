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

export type BoardMessage = { seq: number; org_id: number } & (
  | { type: "session.updated"; data: SessionCard }
  | { type: "event.created"; data: EventInfo }
  | { type: "repo.files"; data: { repo_id: number } }
);

export type BoardSnapshot = { seq: number; sessions: SessionCard[] };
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
