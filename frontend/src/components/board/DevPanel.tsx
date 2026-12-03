"use client";

import {
  ChevronDown,
  File,
  GitBranch,
  History,
  TriangleAlert,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";

import ActivityPill from "@/components/board/ActivityPill";
import { useBoard, useNow } from "@/components/board/BoardProvider";
import { SEVERITY_STYLE } from "@/components/board/SeverityBadge";
import {
  ACTIVITY_LABEL,
  goalOf,
  involves,
  isLiveTurn,
  timeAgo,
  type SessionCard,
  type TurnInfo,
} from "@/lib/board";
import { cn } from "@/lib/utils";

export type Selection =
  | { kind: "dev"; userId: number }
  | { kind: "turn"; sessionId: number; turnId: number }
  | null;

export type DevGroup = {
  userId: number;
  name: string;
  sessions: SessionCard[];
};

// One card per developer: current goal and status, expandable into recent turns.
export default function DevPanel({
  groups,
  expanded,
  onToggle,
  selection,
  onSelect,
}: {
  groups: DevGroup[];
  expanded: Set<number>;
  onToggle: (userId: number) => void;
  selection: Selection;
  onSelect: (selection: Selection) => void;
}) {
  return (
    <ul className="flex flex-col gap-3">
      <AnimatePresence initial={false}>
        {groups.map((group) => (
          <motion.li
            key={group.userId}
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <DevCard
              group={group}
              open={expanded.has(group.userId)}
              onToggle={() => onToggle(group.userId)}
              selection={selection}
              onSelect={onSelect}
            />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function DevCard({
  group,
  open,
  onToggle,
  selection,
  onSelect,
}: {
  group: DevGroup;
  open: boolean;
  onToggle: () => void;
  selection: Selection;
  onSelect: (selection: Selection) => void;
}) {
  const { orgId, repoId, flags, colorFor } = useBoard();
  const myFlags = flags.filter(
    (f) => f.repo_id === repoId && involves(f, group.userId),
  );
  const worst = myFlags.find((f) => f.severity === "high") ?? myFlags[0];
  const color = colorFor(group.userId);
  // the session to summarize: the newest open one, else the newest overall
  const lead =
    group.sessions.find((s) => s.status !== "ended") ?? group.sessions[0];
  const ended = lead.status === "ended";
  const devSelected =
    selection?.kind === "dev" && selection.userId === group.userId;
  // expanded view: open sessions only (or the latest one if all ended)
  const openSessions = group.sessions.filter((s) => s.status !== "ended");
  const shown = openSessions.length ? openSessions : [lead];
  const earlier = group.sessions.length - shown.length;

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border bg-card transition-colors",
        (open || devSelected) && "border-indigo-200",
        devSelected && "ring-1 ring-indigo-200",
      )}
    >
      <div
        className={cn(
          "flex items-start gap-3 px-4 py-3",
          open && "bg-indigo-50/50",
          ended && "opacity-70",
        )}
      >
        <button
          type="button"
          onClick={() =>
            onSelect(devSelected ? null : { kind: "dev", userId: group.userId })
          }
          className="flex min-w-0 flex-1 items-start gap-3 text-left"
          title="Highlight this developer's files"
        >
          <span className="relative mt-1.5 flex size-2.5 shrink-0">
            {lead.status === "active" && (
              <span
                className="absolute inline-flex size-full animate-ping rounded-full opacity-40"
                style={{ backgroundColor: color }}
              />
            )}
            <span
              className="relative size-2.5 rounded-full"
              style={{ backgroundColor: ended ? "#a3a3a3" : color }}
            />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-semibold leading-6">
              {group.name}
            </span>
            <span className="block truncate text-sm text-muted-foreground">
              {goalOf(lead)}
            </span>
          </span>
        </button>
        {worst && (
          <Link
            href={`/orgs/${orgId}/flags?flag=${worst.id}`}
            className="mt-0.5 inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs font-medium hover:bg-muted"
            title={`${myFlags.length} open ${myFlags.length === 1 ? "flag" : "flags"}`}
          >
            <TriangleAlert
              className={cn("size-3.5", SEVERITY_STYLE[worst.severity].icon)}
            />
            <span className="tabular-nums">{myFlags.length}</span>
          </Link>
        )}
        <ActivityPill activity={lead.activity} className="mt-0.5" />
        <button
          type="button"
          onClick={onToggle}
          className="mt-0.5 rounded-md p-1 text-muted-foreground hover:bg-muted"
          aria-expanded={open}
          aria-label={open ? "Hide turns" : "Show turns"}
        >
          <ChevronDown
            className={cn("size-4 transition-transform", !open && "-rotate-90")}
          />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="border-t"
          >
            {shown.map((session) => (
              <SessionTurns
                key={session.id}
                session={session}
                color={color}
                selection={selection}
                onSelect={onSelect}
              />
            ))}
            {earlier > 0 && (
              <p className="border-t px-4 py-2 text-xs text-muted-foreground">
                +{earlier} earlier {earlier === 1 ? "session" : "sessions"}{" "}
                today ·{" "}
                <Link href={`/orgs/${orgId}/sessions`} className="underline">
                  history
                </Link>
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function SessionTurns({
  session,
  color,
  selection,
  onSelect,
}: {
  session: SessionCard;
  color: string;
  selection: Selection;
  onSelect: (selection: Selection) => void;
}) {
  const { orgId } = useBoard();
  const now = useNow();

  return (
    <div className="px-3 py-3">
      <div className="mb-2 flex items-center gap-2 px-1 text-xs text-muted-foreground">
        <GitBranch className="size-3.5" />
        <span className="truncate font-mono">
          {session.branch ?? "detached"}
        </span>
        <span>·</span>
        <span className="shrink-0">
          {session.turn_count} {session.turn_count === 1 ? "turn" : "turns"}
        </span>
        <Link
          href={`/orgs/${orgId}/sessions/${session.id}`}
          className="ml-auto flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground"
        >
          <History className="size-3.5" /> Replay
        </Link>
      </div>
      {session.turns.length === 0 && (
        <p className="px-1 py-2 text-sm text-muted-foreground">
          Waiting for the first prompt.
        </p>
      )}
      <ol className="relative flex flex-col gap-2">
        {session.turns.map((turn, i) => (
          <TurnItem
            key={turn.id}
            session={session}
            turn={turn}
            color={color}
            last={i === session.turns.length - 1}
            now={now}
            selected={
              selection?.kind === "turn" && selection.turnId === turn.id
            }
            onSelect={() =>
              onSelect(
                selection?.kind === "turn" && selection.turnId === turn.id
                  ? null
                  : { kind: "turn", sessionId: session.id, turnId: turn.id },
              )
            }
          />
        ))}
      </ol>
    </div>
  );
}

const MAX_CHIPS = 3;

function TurnItem({
  session,
  turn,
  color,
  last,
  now,
  selected,
  onSelect,
}: {
  session: SessionCard;
  turn: TurnInfo;
  color: string;
  last: boolean;
  now: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const live = isLiveTurn(session, turn);
  const meta = live
    ? `${ACTIVITY_LABEL[session.activity]} · ${timeAgo(turn.started_at, now)} – live`
    : `${turn.ended_at ? "Done" : "Stopped"} · ${timeAgo(turn.ended_at ?? turn.started_at, now)}`;

  return (
    <li className="relative flex gap-3 pl-1">
      {/* timeline rail */}
      <span className="flex w-3 shrink-0 flex-col items-center pt-4">
        <span
          className={cn(
            "size-2.5 rounded-full border-2",
            !live && "border-neutral-300 bg-card",
          )}
          style={
            live ? { backgroundColor: color, borderColor: color } : undefined
          }
        />
        {!last && <span className="mt-1 w-px flex-1 bg-border" />}
      </span>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          "min-w-0 flex-1 rounded-lg border px-3 py-2.5 text-left transition-colors",
          live
            ? "border-indigo-100 bg-indigo-50/70"
            : "bg-card hover:bg-muted/40",
          selected && "border-indigo-300 ring-1 ring-indigo-200",
        )}
      >
        <span className="flex items-start gap-2">
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-sm font-semibold leading-5">
              {turn.goal || "Untitled turn"}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {meta}
            </span>
          </span>
          <span
            className={cn(
              "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
              live
                ? "bg-indigo-100 text-indigo-700"
                : "bg-muted text-muted-foreground",
            )}
          >
            {live ? "Now" : "Prior"}
          </span>
        </span>
        {turn.summary && !live && (
          <span className="mt-1.5 line-clamp-2 block text-xs text-muted-foreground">
            {turn.summary}
          </span>
        )}
        {turn.files.length > 0 && (
          <span className="mt-2 flex flex-wrap gap-1.5">
            {turn.files.slice(0, MAX_CHIPS).map((f) => (
              <span
                key={f.path}
                className="inline-flex max-w-full items-center gap-1 rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px]"
              >
                <File className="size-3 shrink-0 opacity-60" />
                <span className="truncate">{f.path}</span>
              </span>
            ))}
            {turn.files.length > MAX_CHIPS && (
              <span className="rounded-md px-1 py-0.5 text-[11px] text-muted-foreground">
                +{turn.files.length - MAX_CHIPS} more
              </span>
            )}
          </span>
        )}
      </button>
    </li>
  );
}
