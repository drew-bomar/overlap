"use client";

import {
  ChevronLeft,
  ChevronRight,
  File,
  Folder,
  Layers,
  Play,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  useBoard,
  useNow,
  useRepoFiles,
} from "@/components/board/BoardProvider";
import { computeMarks, tint, type FileMark } from "@/components/board/marks";
import { EmptyState } from "@/components/board/TeamBoard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import {
  ACTIVITY_LABEL,
  isLiveTurn,
  repoName,
  timeAgo,
  type SessionCard,
} from "@/lib/board";
import { ancestors, buildTree, type TreeNode } from "@/lib/tree";
import { cn } from "@/lib/utils";

const VISIBLE_FILES = 8;

// One session's turns on a timeline; picking a turn highlights the files it edited.
export default function TurnReplay() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const search = useSearchParams();
  return <SessionReplay key={`${sessionId}:${search.get("turn")}`} />;
}

function SessionReplay() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const { orgId, sessions, colorFor } = useBoard();
  const [detail, setDetail] = useState<SessionCard | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const search = useSearchParams();
  // turn id; null = latest. ?turn= (from a flag) opens that turn first
  const [picked, setPicked] = useState<number | null>(
    Number(search.get("turn")) || null,
  );
  const now = useNow();

  // refetch whenever the live board reports activity in this session
  const liveCard = sessions.find((s) => s.id === Number(sessionId));
  const liveStamp = liveCard?.last_event_at;
  useEffect(() => {
    const controller = new AbortController();
    api<SessionCard>(`/orgs/${orgId}/sessions/${sessionId}`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) {
          setDetail(data);
          setError("");
          setMissing(false);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 404) setMissing(true);
        else setError(err.message);
      });
    return () => controller.abort();
  }, [orgId, sessionId, liveStamp, attempt]);

  const repoFiles = useRepoFiles(detail?.repo_id ?? null);
  const turns = useMemo(() => [...(detail?.turns ?? [])].reverse(), [detail]); // oldest first
  const index = Math.max(
    0,
    picked === null
      ? turns.length - 1
      : turns.findIndex((t) => t.id === picked),
  );
  const turn = turns[index];

  // arrow keys step through turns
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        (e.target instanceof HTMLElement &&
          e.target.closest(
            "input, textarea, select, [contenteditable], [role=dialog]",
          ))
      )
        return;
      if (e.key === "ArrowLeft" && index > 0) setPicked(turns[index - 1].id);
      if (e.key === "ArrowRight" && index < turns.length - 1)
        setPicked(turns[index + 1].id);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, turns]);

  const sessionPaths = useMemo(() => {
    const paths = new Set<string>();
    for (const t of turns) for (const f of t.files) paths.add(f.path);
    return paths;
  }, [turns]);

  // which turns (T1, T3...) touched each file
  const turnsByFile = useMemo(() => {
    const map = new Map<string, number[]>();
    turns.forEach((t, i) => {
      for (const f of t.files)
        map.set(f.path, [...(map.get(f.path) ?? []), i + 1]);
    });
    return map;
  }, [turns]);

  const tree = useMemo(
    () => buildTree([...(repoFiles?.files ?? []), ...sessionPaths]),
    [repoFiles, sessionPaths],
  );
  const selectedFiles = useMemo(
    () => new Set(turn?.files.map((f) => f.path) ?? []),
    [turn],
  );
  // live activity from everyone in this repo, so replay never hides what's happening now
  const liveMarks = useMemo(
    () =>
      computeMarks(
        sessions.filter((s) => s.repo_id === detail?.repo_id),
        colorFor,
      ),
    [sessions, detail, colorFor],
  );

  if (missing) {
    return (
      <EmptyState
        title="Session not found"
        body="It may belong to another organization."
        action={{ href: `/orgs/${orgId}/sessions`, label: "All sessions" }}
      />
    );
  }

  if (!detail) {
    if (error)
      return (
        <p role="alert" className="p-6 text-sm text-red-700">
          {error}{" "}
          <button
            className="underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </button>
        </p>
      );
    return (
      <main className="flex flex-col gap-4 px-4 py-6 md:px-8">
        <Skeleton className="h-10 w-80 max-w-full" />
        <Skeleton className="h-80 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </main>
    );
  }

  const session = liveCard ?? detail;
  const name = repoName(detail.repo);

  return (
    <main className="flex min-w-0 flex-col gap-5 px-4 py-6 md:px-8">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Turn replay</h1>
        <span className="hidden h-6 w-px bg-border sm:block" />
        <p className="min-w-0 flex-1 truncate text-muted-foreground">
          <span className="text-foreground">{detail.user_name}</span>
          {turn?.goal && <> · {turn.goal}</>}
          <span className="ml-2 font-mono text-xs">{detail.branch}</span>
        </p>
        <Button
          asChild
          variant="secondary"
          className="bg-indigo-50 text-indigo-900 hover:bg-indigo-100"
        >
          <Link href={`/orgs/${orgId}`}>
            <Play className="size-4 fill-current" /> Back to live
          </Link>
        </Button>
      </div>

      <section className="rounded-xl border bg-card p-2 md:p-3">
        <div className="flex flex-wrap items-center justify-between gap-3 px-2 pb-2">
          <span className="flex items-center gap-2 font-semibold">
            <Folder className="size-[18px] text-muted-foreground" /> {name}
          </span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="h-3.5 w-5 rounded border border-dashed border-indigo-400 bg-indigo-50" />
            Edited in selected turn
          </span>
        </div>
        <ReplayTree
          node={tree}
          depth={0}
          open={ancestors(sessionPaths)}
          selected={selectedFiles}
          sessionPaths={sessionPaths}
          turnsByFile={turnsByFile}
          liveMarks={liveMarks}
        />
      </section>

      <section className="rounded-xl border bg-card">
        <div className="flex items-center gap-4 px-4 pt-4 md:px-6">
          <div className="shrink-0">
            <h2 className="text-lg font-semibold">Turn history</h2>
            <p className="text-sm text-muted-foreground">
              {turns.length} {turns.length === 1 ? "turn" : "turns"}
            </p>
          </div>
          <Timeline
            labels={turns.map((t) => t.goal || "Untitled turn")}
            index={index}
            onPick={(i) => setPicked(turns[i].id)}
          />
          <div className="hidden shrink-0 gap-2 sm:flex">
            <Button
              variant="outline"
              size="icon"
              disabled={index === 0}
              onClick={() => setPicked(turns[index - 1].id)}
              aria-label="Previous turn"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              disabled={index >= turns.length - 1}
              onClick={() => setPicked(turns[index + 1].id)}
              aria-label="Next turn"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>

        {turn ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3 border-t px-4 py-4 md:px-6">
            <span className="rounded-md bg-indigo-100 px-2 py-1 text-sm font-semibold text-indigo-700">
              T{index + 1}
            </span>
            <span className="min-w-0 text-base font-semibold">
              {turn.goal || "Untitled turn"}
            </span>
            <span className="text-sm text-muted-foreground">
              {detail.user_name} · {timeAgo(turn.started_at, now)}
              {isLiveTurn(session, turn) && (
                <span className="ml-2 rounded bg-green-50 px-1.5 py-0.5 text-xs font-medium text-green-700">
                  Live · {ACTIVITY_LABEL[session.activity].toLowerCase()}
                </span>
              )}
            </span>
            <span className="flex items-center gap-2 text-sm">
              <Layers className="size-4 text-muted-foreground" />
              {turn.files.length} {turn.files.length === 1 ? "file" : "files"}{" "}
              changed
            </span>
            <span className="flex flex-wrap gap-1.5">
              {turn.files.map((f) => (
                <span
                  key={f.path}
                  className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs"
                >
                  {f.path}
                </span>
              ))}
            </span>
            {turn.summary && (
              <p className="basis-full text-sm text-muted-foreground">
                {turn.summary}
              </p>
            )}
          </div>
        ) : (
          <p className="px-6 py-6 text-sm text-muted-foreground">
            This session has no turns yet.
          </p>
        )}
      </section>
    </main>
  );
}

function Timeline({
  labels,
  index,
  onPick,
}: {
  labels: string[];
  index: number;
  onPick: (i: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);

  // keep the selected turn in view when stepping through long sessions
  useEffect(() => {
    active.current?.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, [index]);

  return (
    <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto pb-2">
      <ol className="relative flex min-w-max px-2">
        {labels.map((label, i) => (
          <li key={i} className="relative flex w-36 flex-col items-center">
            {/* rail between dots; the part up to the selected turn is colored */}
            {i > 0 && (
              <span
                className={cn(
                  "absolute top-[11px] right-1/2 h-0.5 w-full",
                  i <= index ? "bg-indigo-300" : "bg-border",
                )}
              />
            )}
            <button
              ref={i === index ? active : undefined}
              type="button"
              onClick={() => onPick(i)}
              className="relative z-10 flex flex-col items-center gap-1.5 px-2 pt-1"
              aria-current={i === index}
            >
              {/* fixed-height slot so the bigger selected dot doesn't shift its label */}
              <span className="flex h-4 items-center">
                <span
                  className={cn(
                    "rounded-full border-2 border-card transition-all",
                    i === index
                      ? "size-4 bg-indigo-600 ring-4 ring-indigo-100"
                      : "size-3 bg-neutral-400 hover:bg-neutral-600",
                  )}
                />
              </span>
              <span className="text-sm font-semibold">T{i + 1}</span>
              <span
                className={cn(
                  "line-clamp-2 rounded-md px-2 py-0.5 text-center text-xs leading-4",
                  i === index
                    ? "bg-indigo-50 font-medium text-indigo-900"
                    : "text-muted-foreground",
                )}
              >
                {label}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

type TreeProps = {
  node: TreeNode;
  depth: number;
  open: Set<string>;
  selected: Set<string>;
  sessionPaths: Set<string>;
  turnsByFile: Map<string, number[]>;
  liveMarks: Map<string, FileMark>;
};

function ReplayTree(props: TreeProps) {
  const { node, depth } = props;
  const [showAll, setShowAll] = useState(false);
  const dirs = node.children.filter((c) => c.type === "dir");
  let files = node.children.filter((c) => c.type === "file");
  const hidden = showAll
    ? 0
    : Math.max(
        0,
        files.filter((f) => !relevant(f.path, props)).length - VISIBLE_FILES,
      );
  if (hidden > 0) {
    const quiet = files
      .filter((f) => !relevant(f.path, props))
      .slice(0, VISIBLE_FILES);
    files = files.filter((f) => relevant(f.path, props) || quiet.includes(f));
  }

  return (
    <ul>
      {dirs.map((dir) => (
        <ReplayDir key={dir.path} {...props} node={dir} />
      ))}
      {files.map((file) => (
        <ReplayFile key={file.path} {...props} node={file} />
      ))}
      {hidden > 0 && (
        <li>
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="py-1 text-xs text-muted-foreground hover:text-foreground"
            style={{ paddingLeft: 12 + Math.min(depth, 4) * 20 + 24 }}
          >
            Show {hidden} more
          </button>
        </li>
      )}
    </ul>
  );
}

function relevant(path: string, props: TreeProps): boolean {
  return props.sessionPaths.has(path) || props.liveMarks.has(path);
}

function ReplayDir(props: TreeProps) {
  const { node, depth, open: openSet } = props;
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? openSet.has(node.path);

  return (
    <li>
      <button
        type="button"
        onClick={() => setToggled(!open)}
        className="flex w-full items-center gap-2 rounded-md py-1.5 pr-3 text-left hover:bg-muted/50"
        style={{ paddingLeft: 12 + Math.min(depth, 4) * 20 }}
        aria-expanded={open}
      >
        <ChevronRight
          className={cn(
            "size-4 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <Folder className="size-[18px] text-muted-foreground" />
        <span className="min-w-0 truncate font-semibold" title={node.path}>
          {node.name}/
        </span>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {node.fileCount}
        </span>
      </button>
      {open && <ReplayTree {...props} depth={depth + 1} />}
    </li>
  );
}

function ReplayFile(props: TreeProps) {
  const { node, depth, selected, turnsByFile, liveMarks } = props;
  const isSelected = selected.has(node.path);
  const touchedIn = turnsByFile.get(node.path) ?? [];
  const live = liveMarks.get(node.path)?.presence.filter((p) => p.live) ?? [];

  return (
    <li
      className={cn(
        "my-0.5 flex items-center gap-3 rounded-md border border-transparent py-1.5 pr-3 text-sm transition-colors",
        isSelected && "border-dashed border-indigo-400 bg-indigo-50/70",
      )}
      style={{ paddingLeft: 12 + Math.min(depth, 4) * 20 + 24 }}
    >
      <File className="size-4 shrink-0 text-muted-foreground" />
      <span
        title={node.path}
        className={cn(
          "min-w-0 truncate",
          touchedIn.length ? "font-semibold" : "text-muted-foreground",
        )}
      >
        {node.name}
      </span>
      {touchedIn.length > 0 && (
        <span className="hidden max-w-40 flex-wrap gap-1 sm:flex">
          {touchedIn.map((n) => (
            <span
              key={n}
              className="rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground"
            >
              T{n}
            </span>
          ))}
        </span>
      )}
      <span className="ml-auto flex max-w-[45%] flex-wrap items-center justify-end gap-2">
        {live.map((p) => (
          <span
            key={p.session.id}
            className="flex items-center gap-1.5 text-xs"
          >
            <span
              className="size-2 rounded-full"
              style={{ backgroundColor: p.color }}
            />
            <span className="hidden md:inline">
              {p.session.user_name} ·{" "}
              {ACTIVITY_LABEL[p.session.activity].toLowerCase()}
            </span>
            <span
              className="rounded px-1.5 py-0.5 font-medium"
              style={{ backgroundColor: tint(p.color, "1f"), color: p.color }}
            >
              Live
            </span>
          </span>
        ))}
        {isSelected && (
          <span className="hidden rounded bg-indigo-100/70 px-2 py-0.5 text-xs text-indigo-800 lg:inline">
            Edited in selected turn
          </span>
        )}
      </span>
    </li>
  );
}
