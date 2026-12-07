"use client";

import { ChevronRight, GitBranch } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import ActivityPill from "@/components/board/ActivityPill";
import { useBoard, useNow } from "@/components/board/BoardProvider";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { goalOf, repoName, timeAgo, type SessionCard } from "@/lib/board";

// Every session in the selected repo, newest first; each row opens its turn replay.
export default function SessionList() {
  const { orgId, repoId } = useBoard();
  return <RepoSessions key={`${orgId}:${repoId}`} />;
}

function RepoSessions() {
  const { orgId, repos, repoId, sessions: live, colorFor } = useBoard();
  const repo = repos.find((r) => r.id === repoId);
  const [history, setHistory] = useState<SessionCard[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const now = useNow();

  useEffect(() => {
    if (!repoId) return;
    const controller = new AbortController();
    api<SessionCard[]>(`/orgs/${orgId}/sessions?repo_id=${repoId}&limit=100`, {
      signal: controller.signal,
    })
      .then((rows) => {
        if (!controller.signal.aborted) {
          setHistory(rows);
          setError("");
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [orgId, repoId, attempt]);

  // live cards are fresher than the fetched list, so they win
  const rows = useMemo(() => {
    const merged = new Map((history ?? []).map((s) => [s.id, s]));
    for (const s of live) if (s.repo_id === repoId) merged.set(s.id, s);
    return [...merged.values()].sort((a, b) =>
      b.last_event_at.localeCompare(a.last_event_at),
    );
  }, [history, live, repoId]);

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Sessions</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Every agent session in {repo ? repoName(repo.remote) : "this repo"}.
        Open one to replay its turns.
      </p>

      <div className="mt-6 overflow-hidden rounded-xl border bg-card">
        {error ? (
          <p role="alert" className="p-4 text-sm text-red-700">
            {error}{" "}
            <button
              className="underline"
              onClick={() => setAttempt((n) => n + 1)}
            >
              Try again
            </button>
          </p>
        ) : history === null && repoId !== null ? (
          <div className="flex flex-col gap-2 p-4">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            No sessions yet.
          </p>
        ) : (
          <ul className="divide-y">
            {rows.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/orgs/${orgId}/sessions/${s.id}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-muted/40 lg:grid-cols-[160px_minmax(0,1fr)_180px_90px_100px_20px]"
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          s.status === "ended"
                            ? "#a3a3a3"
                            : colorFor(s.user_id),
                      }}
                    />
                    <span className="truncate">{s.user_name}</span>
                  </span>
                  <span className="col-span-2 row-start-2 truncate text-sm text-muted-foreground lg:col-span-1 lg:row-start-auto lg:text-foreground">
                    {goalOf(s)}
                  </span>
                  <span className="hidden items-center gap-1.5 truncate font-mono text-xs text-muted-foreground lg:flex">
                    <GitBranch className="size-3.5 shrink-0" />
                    <span className="truncate">{s.branch ?? "detached"}</span>
                  </span>
                  <ActivityPill
                    activity={s.activity}
                    className="col-start-2 row-start-1 justify-self-end lg:col-start-auto lg:row-start-auto lg:justify-self-start"
                  />
                  <span className="hidden text-right text-xs tabular-nums text-muted-foreground lg:block">
                    {s.turn_count} {s.turn_count === 1 ? "turn" : "turns"} ·{" "}
                    {timeAgo(s.last_event_at, now)}
                  </span>
                  <ChevronRight className="hidden size-4 text-muted-foreground lg:block" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
