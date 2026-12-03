// Who is touching which file right now, worked out from the live session cards.

import { isLiveTurn, type SessionCard } from "@/lib/board";

export type Presence = {
  session: SessionCard;
  color: string;
  live: boolean; // edited in the session's current, still-running turn
};

export type FileMark = {
  presence: Presence[];
  prior: boolean; // edited in an earlier turn of a session that's still open
};

export function computeMarks(
  sessions: SessionCard[],
  colorFor: (userId: number) => string,
): Map<string, FileMark> {
  const marks = new Map<string, FileMark>();
  for (const session of sessions) {
    if (session.status === "ended") continue;
    const current = session.turns[0];
    const liveFiles = new Set(
      current && isLiveTurn(session, current)
        ? current.files.map((f) => f.path)
        : [],
    );
    for (const file of session.files) {
      const mark = marks.get(file.path) ?? { presence: [], prior: false };
      const live = liveFiles.has(file.path);
      mark.presence.push({ session, color: colorFor(session.user_id), live });
      if (!live) mark.prior = true;
      marks.set(file.path, mark);
    }
  }
  return marks;
}

// Two or more developers on one file: the early warning the analyst will refine.
export function overlapping(mark: FileMark | undefined): boolean {
  if (!mark) return false;
  return new Set(mark.presence.map((p) => p.session.user_id)).size > 1;
}

// light tint of a hex color for backgrounds: "#16a34a" -> "#16a34a14"
export function tint(hex: string, alpha: string): string {
  return `${hex}${alpha}`;
}
