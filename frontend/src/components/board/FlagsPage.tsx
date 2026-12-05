"use client";

import {
  ArrowLeftRight,
  CheckCircle2,
  File,
  GitBranch,
  History,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import ActivityPill from "@/components/board/ActivityPill";
import { useBoard, useNow } from "@/components/board/BoardProvider";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import SeverityBadge, {
  SEVERITY_STYLE,
} from "@/components/board/SeverityBadge";
import {
  analystLabel,
  involves,
  landedSides,
  repoName,
  SEVERITY_RANK,
  timeAgo,
  type FlagInfo,
  type FlagSide,
  type Severity,
} from "@/lib/board";
import { cn } from "@/lib/utils";

type Scope = "all" | "mine";

// Inbox of open conflict flags: a filterable list beside the selected flag's details.
export default function FlagsPage() {
  const { orgId, flags, me, repos, repoId } = useBoard();
  const router = useRouter();
  const params = useSearchParams();
  const [scope, setScope] = useState<Scope>("all");
  const [minSeverity, setMinSeverity] = useState<Severity>("low");
  const now = useNow();
  const repo = repos.find((r) => r.id === repoId);

  const visible = useMemo(
    () =>
      flags.filter(
        (f) =>
          f.repo_id === repoId &&
          SEVERITY_RANK[f.severity] >= SEVERITY_RANK[minSeverity] &&
          (scope === "all" || involves(f, me?.id)),
      ),
    [flags, repoId, minSeverity, scope, me],
  );
  const requested = Number(params.get("flag"));
  const selected =
    visible.find((f) => f.id === requested) ?? visible[0] ?? null;
  const mineCount = flags.filter(
    (f) => f.repo_id === repoId && involves(f, me?.id),
  ).length;

  const select = (id: number) =>
    router.replace(`/orgs/${orgId}/flags?flag=${id}`, { scroll: false });

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 md:px-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Flags</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Sessions in {repo ? repoName(repo.remote) : "this repo"} whose edits
            overlap, caught before anyone opens a PR
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: "all", label: "Everyone" },
              {
                value: "mine",
                label: `Involving me${mineCount ? ` · ${mineCount}` : ""}`,
              },
            ]}
          />
          <Segmented
            value={minSeverity}
            onChange={setMinSeverity}
            options={[
              { value: "low", label: "All" },
              { value: "medium", label: "Medium+" },
              { value: "high", label: "High" },
            ]}
          />
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed py-20 text-center">
          <CheckCircle2 className="mb-3 size-8 text-green-500" />
          <p className="font-medium">No overlapping work</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            When two open sessions edit the same file, Overlap flags it here and
            alerts both developers.
          </p>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          <ul className="flex flex-col gap-2 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto lg:pr-1">
            <AnimatePresence initial={false}>
              {visible.map((flag) => (
                <motion.li
                  key={flag.id}
                  layout
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0 }}
                >
                  <FlagRow
                    flag={flag}
                    active={flag.id === selected?.id}
                    mine={involves(flag, me?.id)}
                    now={now}
                    onClick={() => select(flag.id)}
                  />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          {selected && (
            <FlagDetail key={selected.id} flag={selected} now={now} />
          )}
        </div>
      )}
    </main>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-md px-3 py-1 text-sm text-muted-foreground transition-colors",
            value === o.value &&
              "bg-background font-medium text-foreground shadow-sm",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function FlagRow({
  flag,
  active,
  mine,
  now,
  onClick,
}: {
  flag: FlagInfo;
  active: boolean;
  mine: boolean;
  now: number;
  onClick: () => void;
}) {
  const { colorFor } = useBoard();
  const [a, b] = flag.sides;

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative flex w-full overflow-hidden rounded-xl border bg-card text-left transition-colors hover:bg-muted/30",
        active && "border-indigo-300 bg-indigo-50/40 ring-1 ring-indigo-200",
      )}
    >
      <span
        className={cn("w-1 shrink-0", SEVERITY_STYLE[flag.severity].stripe)}
      />
      <span className="min-w-0 flex-1 px-4 py-3">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span
            className="size-2 rounded-full"
            style={{ backgroundColor: colorFor(a.user_id) }}
          />
          {a.user_name}
          <ArrowLeftRight className="size-3.5 text-muted-foreground" />
          <span
            className="size-2 rounded-full"
            style={{ backgroundColor: colorFor(b.user_id) }}
          />
          {b.user_name}
          {mine && (
            <span className="ml-auto rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
              You
            </span>
          )}
        </span>
        <span className="mt-1 block truncate font-mono text-xs text-muted-foreground">
          {flag.files.join(", ")}
        </span>
        <span className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <span
            className={cn("font-medium", SEVERITY_STYLE[flag.severity].icon)}
          >
            {SEVERITY_STYLE[flag.severity].label}
          </span>
          · {flag.files.length} {flag.files.length === 1 ? "file" : "files"} ·{" "}
          {timeAgo(flag.updated_at, now)}
          {flag.status === "landed" && (
            <span className="ml-auto rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
              Landed
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

function FlagDetail({ flag, now }: { flag: FlagInfo; now: number }) {
  const { orgId } = useBoard();
  const [a, b] = flag.sides;
  const landed = landedSides(flag);
  const [dismissing, setDismissing] = useState(false);

  // the server publishes flag.updated (closed), which removes it from every board
  async function dismissFlag() {
    setDismissing(true);
    try {
      await api(`/orgs/${orgId}/flags/${flag.id}/dismiss`, { method: "POST" });
      toast.success("Flag dismissed");
    } catch (err) {
      toast.error((err as Error).message);
      setDismissing(false);
    }
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="order-first flex min-w-0 flex-col gap-6 rounded-2xl border bg-card p-5 md:p-7 lg:order-none lg:self-start"
    >
      <div className="flex flex-wrap items-center gap-3">
        <SeverityBadge severity={flag.severity} />
        <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium capitalize text-muted-foreground">
          {flag.status}
        </span>
        <span className="ml-auto text-xs text-muted-foreground">
          Flagged {timeAgo(flag.created_at, now)}
          {flag.updated_at !== flag.created_at &&
            ` · updated ${timeAgo(flag.updated_at, now)}`}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={dismissFlag}
          disabled={dismissing}
          title="Close this flag: the overlap is fine"
        >
          <X className="size-3.5" /> Dismiss
        </Button>
      </div>

      {landed && (
        <div className="flex items-start gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm">
          <Upload className="mt-0.5 size-4 shrink-0 text-indigo-600" />
          <p>
            <span className="font-medium">
              {landed.pushed.user_name} pushed
            </span>{" "}
            their side. {landed.waiting.user_name} should pull or rebase before
            pushing; the flag closes once they do.
          </p>
        </div>
      )}

      <h2 className="text-xl font-semibold tracking-tight">
        {flag.files.length === 1
          ? `Both sessions are editing ${flag.files[0]}`
          : `Both sessions are editing ${flag.files.length} of the same files`}
      </h2>

      {/* the two sides face each other with the shared files between them */}
      <div className="grid items-stretch gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,220px)_minmax(0,1fr)]">
        <SideCard side={a} />
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/30 px-3 py-4">
          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Shared files
          </span>
          <ul className="flex w-full flex-col gap-1.5">
            {flag.files.map((path) => (
              <li
                key={path}
                className="flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 font-mono text-xs"
                title={path}
              >
                <File className="size-3 shrink-0 opacity-60" />
                <span className="truncate">{path}</span>
              </li>
            ))}
          </ul>
        </div>
        <SideCard side={b} />
      </div>

      <div className="rounded-xl bg-muted/40 p-4">
        <div className="mb-1.5 flex items-center gap-2 text-sm font-medium">
          <Sparkles className="size-4 text-indigo-500" /> Analyst
          <span className="ml-auto rounded-md bg-background px-2 py-0.5 text-xs font-normal text-muted-foreground ring-1 ring-border">
            {analystLabel(flag.analyst)}
          </span>
        </div>
        <p className="text-sm leading-6 text-muted-foreground">
          {flag.explanation}
        </p>
      </div>
    </motion.section>
  );
}

function SideCard({ side }: { side: FlagSide }) {
  const { orgId, sessions, colorFor } = useBoard();
  const color = colorFor(side.user_id);
  const live = sessions.find((s) => s.id === side.session_id);

  return (
    <div className="relative flex flex-col overflow-hidden rounded-xl border">
      <span className="h-1" style={{ backgroundColor: color }} />
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-center gap-2">
          <span
            className="size-2.5 rounded-full"
            style={{ backgroundColor: color }}
          />
          <span className="font-semibold">{side.user_name}</span>
          {live && (
            <ActivityPill activity={live.activity} className="ml-auto" />
          )}
        </div>
        <p className="line-clamp-3 text-sm">{side.goal || "Untitled turn"}</p>
        <span className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <GitBranch className="size-3.5" />
          {side.branch ?? "detached"}
        </span>
        <Link
          href={`/orgs/${orgId}/sessions/${side.session_id}?turn=${side.turn_id}`}
          className="mt-auto inline-flex items-center gap-1.5 self-start rounded-md px-2 py-1 text-sm text-indigo-700 hover:bg-indigo-50"
        >
          <History className="size-4" /> Replay this turn
        </Link>
      </div>
    </div>
  );
}
