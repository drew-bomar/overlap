"use client";

import {
  Check,
  ChevronDown,
  FolderGit2,
  GitBranch,
  TerminalSquare,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useBoard, useRepoFiles } from "@/components/board/BoardProvider";
import DevPanel, {
  type DevGroup,
  type Selection,
} from "@/components/board/DevPanel";
import { computeMarks } from "@/components/board/marks";
import RepoMap from "@/components/board/RepoMap";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { ACTIVITY_LABEL, isOpen, repoName } from "@/lib/board";
import { buildTree } from "@/lib/tree";

export default function TeamBoard() {
  const { repoId } = useBoard();
  return <RepoBoard key={repoId} />;
}

function RepoBoard() {
  const { orgId, repos, repoId, sessions, status, colorFor, error } =
    useBoard();
  const repo = repos.find((r) => r.id === repoId);
  const repoFiles = useRepoFiles(repoId);
  const [branch, setBranch] = useState<string | null>(null); // null = all branches
  const [selection, setSelection] = useState<Selection>(null);
  const [expanded, setExpanded] = useState<Set<number> | null>(null);

  const repoSessions = useMemo(
    () => sessions.filter((s) => s.repo_id === repoId),
    [sessions, repoId],
  );
  const branches = useMemo(
    () =>
      [
        ...new Set(repoSessions.map((s) => s.branch).filter(Boolean)),
      ] as string[],
    [repoSessions],
  );
  const visible = useMemo(
    () =>
      branch ? repoSessions.filter((s) => s.branch === branch) : repoSessions,
    [repoSessions, branch],
  );

  // developers with an open session first, then by latest activity
  const groups = useMemo(() => {
    const byUser = new Map<number, DevGroup>();
    for (const s of visible) {
      const group = byUser.get(s.user_id) ?? {
        userId: s.user_id,
        name: s.user_name,
        sessions: [],
      };
      group.sessions.push(s);
      byUser.set(s.user_id, group);
    }
    return [...byUser.values()].sort(
      (a, b) =>
        Number(b.sessions.some(isOpen)) - Number(a.sessions.some(isOpen)) ||
        b.sessions[0].last_event_at.localeCompare(a.sessions[0].last_event_at),
    );
  }, [visible]);

  // by default the most recently active developer is expanded
  const openGroups =
    expanded ?? new Set(groups.slice(0, 1).map((g) => g.userId));
  const toggle = (userId: number) => {
    const next = new Set(openGroups);
    if (next.has(userId)) next.delete(userId);
    else next.add(userId);
    setExpanded(next);
  };

  const marks = useMemo(
    () => computeMarks(visible, colorFor),
    [visible, colorFor],
  );

  const selectedPaths = useMemo(() => {
    if (!selection) return new Set<string>();
    if (selection.kind === "dev") {
      const mine = visible.filter((s) => s.user_id === selection.userId);
      const open = mine.filter(isOpen);
      return new Set(
        (open.length ? open : mine).flatMap((s) => s.files.map((f) => f.path)),
      );
    }
    const session = visible.find((s) => s.id === selection.sessionId);
    const turn = session?.turns.find((t) => t.id === selection.turnId);
    return new Set(turn?.files.map((f) => f.path) ?? []);
  }, [selection, visible]);

  // the real file list from the hook, plus anything touched that it doesn't have yet
  const tree = useMemo(() => {
    const paths = new Set(repoFiles?.files ?? []);
    for (const s of repoSessions) {
      for (const f of s.files) paths.add(f.path);
      for (const t of s.turns) for (const f of t.files) paths.add(f.path);
    }
    return buildTree(paths);
  }, [repoFiles, repoSessions]);

  const legend = visible.filter((s) => s.status !== "ended");
  const name = repo ? repoName(repo.remote) : "";

  if (error) return <p className="p-6 text-red-600">{error}</p>;

  if (repos.length === 0 && status !== "connecting") {
    return (
      <EmptyState
        title="No repositories connected"
        body="Connect a GitHub repository so your team's agent sessions in it show up here."
        action={{ href: `/orgs/${orgId}/settings`, label: "Open settings" }}
      />
    );
  }

  return (
    <div className="grid flex-1 grid-cols-[minmax(0,1fr)] lg:grid-cols-[380px_minmax(0,1fr)]">
      <aside className="border-b bg-neutral-50/40 lg:sticky lg:top-26 lg:h-[calc(100dvh-6.5rem)] xl:top-14 xl:h-[calc(100dvh-3.5rem)] lg:overflow-y-auto lg:border-r lg:border-b-0">
        <div className="px-4 pt-6 pb-4 md:px-5">
          <h1 className="text-2xl font-semibold tracking-tight">Team board</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Live coding sessions mapped to the repository
          </p>
        </div>
        <div className="px-3 pb-6 md:px-4">
          {status === "connecting" && groups.length === 0 ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-16 rounded-xl" />
              <Skeleton className="h-16 rounded-xl" />
            </div>
          ) : groups.length === 0 ? (
            <div className="rounded-xl border border-dashed px-4 py-6 text-sm text-muted-foreground">
              <TerminalSquare className="mb-2 size-5" />
              No agent sessions in{" "}
              <span className="font-medium text-foreground">{name}</span> in the
              last 12 hours. Start Claude Code in a clone of this repo and it
              appears here live.{" "}
              <Link href={`/orgs/${orgId}/settings`} className="underline">
                Set up the hook
              </Link>
            </div>
          ) : (
            <DevPanel
              groups={groups}
              expanded={openGroups}
              onToggle={toggle}
              selection={selection}
              onSelect={setSelection}
            />
          )}
        </div>
      </aside>

      <main className="min-w-0 px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">
              Repository map
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{repo?.remote}</p>
          </div>
          <Legend
            items={legend.map((s) => ({
              key: s.id,
              color: colorFor(s.user_id),
              label: `${s.user_name} ${ACTIVITY_LABEL[s.activity].toLowerCase()}`,
            }))}
            showSelected={selection !== null}
          />
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3">
          <FolderGit2 className="size-5 text-muted-foreground" />
          <span className="truncate text-lg font-semibold">{name}</span>
          <span className="text-sm tabular-nums text-muted-foreground">
            {tree.fileCount} files
          </span>
          <div className="ml-auto min-w-0 max-w-full">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="gap-2">
                  <GitBranch className="size-4" />
                  <span className="max-w-40 truncate">
                    {branch ?? "All branches"}
                  </span>
                  <ChevronDown className="size-3.5 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setBranch(null)}>
                  <Check className={branch ? "invisible size-4" : "size-4"} />{" "}
                  All branches
                </DropdownMenuItem>
                {branches.length > 0 && <DropdownMenuSeparator />}
                {branches.map((b) => (
                  <DropdownMenuItem key={b} onSelect={() => setBranch(b)}>
                    <Check
                      className={branch === b ? "size-4" : "invisible size-4"}
                    />
                    <span className="font-mono text-xs">{b}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {repoFiles && repoFiles.files.length === 0 && tree.fileCount > 0 && (
          <p className="mb-4 text-xs text-muted-foreground">
            Showing only files agents have touched. Re-run the install command
            from Settings to send the full file list.
          </p>
        )}

        {tree.fileCount === 0 ? (
          <div className="rounded-xl border border-dashed px-6 py-12 text-center text-sm text-muted-foreground">
            The map fills in when the first agent session starts in this repo.
          </div>
        ) : (
          <RepoMap
            tree={tree}
            marks={marks}
            selected={selectedPaths}
            rootLabel={name}
          />
        )}
      </main>
    </div>
  );
}

function Legend({
  items,
  showSelected,
}: {
  items: { key: number; color: string; label: string }[];
  showSelected: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
      {items.map((item) => (
        <span key={item.key} className="flex items-center gap-2">
          <span
            className="size-2.5 rounded-full"
            style={{ backgroundColor: item.color }}
          />
          {item.label}
        </span>
      ))}
      <span className="flex items-center gap-2">
        <span className="h-3.5 w-4 rounded border border-dashed border-neutral-400 bg-neutral-50" />
        Edited in earlier turn
      </span>
      {showSelected && (
        <span className="flex items-center gap-2">
          <span className="h-3.5 w-4 rounded border border-indigo-300 bg-indigo-50" />
          Selected
        </span>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="mx-auto mt-24 max-w-md px-6 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      {action && (
        <Button asChild className="mt-6">
          <Link href={action.href}>{action.label}</Link>
        </Button>
      )}
    </div>
  );
}
