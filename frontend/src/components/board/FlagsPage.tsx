"use client";

import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  File,
  GitBranch,
  History,
  Sparkles,
  TriangleAlert,
  Upload,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import ActivityPill from "@/components/board/ActivityPill";
import { askVenn } from "@/components/board/AskPanel";
import { useBoard, useNow } from "@/components/board/BoardProvider";
import Venn from "@/components/board/Venn";
import SeverityBadge, {
  SEVERITY_STYLE,
} from "@/components/board/SeverityBadge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/api";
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

type Tab = "open" | "closed";
// "everyone", "me", or a teammate's user id
type People = "everyone" | "me" | `${number}`;

const SEVERITY_FILTERS: { value: Severity; label: string }[] = [
  { value: "low", label: "All severities" },
  { value: "medium", label: "Medium and high" },
  { value: "high", label: "High only" },
];

const CLOSED_REASON: Record<string, string> = {
  dismissed: "Dismissed",
  pushed: "Both pushed",
  ended: "Sessions ended",
};

// Inbox of conflict flags: filters and a list on the left, the selected flag's
// details on the right.
export default function FlagsPage() {
  const { orgId, flags, flagsVersion, me, repos, repoId, setRepoId } =
    useBoard();
  const router = useRouter();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>("open");
  const [people, setPeople] = useState<People>("everyone");
  const [minSeverity, setMinSeverity] = useState<Severity>("low");
  const [closedResult, setClosed] = useState<{
    repoId: number;
    rows: FlagInfo[];
  } | null>(null);
  const closed = closedResult?.repoId === repoId ? closedResult.rows : null;
  const [linked, setLinked] = useState<FlagInfo | null>(null);
  const [linkFailure, setLinkFailure] = useState<{
    id: number;
    message: string;
  } | null>(null);
  const [closedError, setClosedError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const details = useRef<HTMLElement>(null);
  const pickedHere = useRef<number | null>(null);
  const requested = Number(params.get("flag"));
  const linkError = linkFailure?.id === requested ? linkFailure.message : "";
  const now = useNow();
  const repo = repos.find((r) => r.id === repoId);

  const openFlags = useMemo(
    () => flags.filter((f) => f.repo_id === repoId),
    [flags, repoId],
  );

  // closed flags aren't on the live board; fetch them, again whenever a flag closes
  useEffect(() => {
    if (tab !== "closed" || repoId === null) return;
    let stale = false;
    api<FlagInfo[]>(`/orgs/${orgId}/flags?closed=true&repo_id=${repoId}`)
      .then((rows) => {
        if (!stale) {
          setClosed({ repoId, rows });
          setClosedError("");
        }
      })
      .catch((err) => {
        if (!stale) setClosedError(err.message);
      });
    return () => {
      stale = true;
    };
  }, [tab, orgId, repoId, flagsVersion, attempt]);

  // A link may name a closed flag or a repo other than the saved selection.
  useEffect(() => {
    if (!requested || pickedHere.current === requested) return;
    let stale = false;
    api<FlagInfo>(`/orgs/${orgId}/flags/${requested}`)
      .then((flag) => {
        if (stale) return;
        setLinked(flag);
        setLinkFailure(null);
        setRepoId(flag.repo_id);
        setTab(flag.status === "closed" ? "closed" : "open");
        setPeople("everyone");
        setMinSeverity("low");
      })
      .catch((err) => {
        if (!stale) setLinkFailure({ id: requested, message: err.message });
      });
    return () => {
      stale = true;
    };
  }, [orgId, requested, setRepoId]);

  const source = useMemo(() => {
    if (tab === "open") return openFlags;
    const rows = closed ?? [];
    return linked?.id === requested &&
      linked.repo_id === repoId &&
      linked.status === "closed" &&
      !rows.some((f) => f.id === linked.id)
      ? [linked, ...rows]
      : rows;
  }, [tab, openFlags, closed, linked, requested, repoId]);
  const teammates = useMemo(() => {
    const byId = new Map<number, string>();
    for (const f of source)
      for (const s of f.sides)
        if (s.user_id !== me?.id) byId.set(s.user_id, s.user_name);
    return [...byId].sort((a, b) => a[1].localeCompare(b[1]));
  }, [source, me]);

  const visible = source.filter(
    (f) =>
      SEVERITY_RANK[f.severity] >= SEVERITY_RANK[minSeverity] &&
      (people === "everyone" ||
        (people === "me"
          ? involves(f, me?.id)
          : f.sides.some((s) => String(s.user_id) === people))),
  );
  const selected =
    visible.find((f) => f.id === requested) ?? visible[0] ?? null;

  const select = (id: number) => {
    pickedHere.current = id;
    setLinkFailure(null);
    router.replace(`/orgs/${orgId}/flags?flag=${id}`, { scroll: false });
    if (window.matchMedia("(max-width: 1023px)").matches)
      details.current?.scrollIntoView({ block: "start" });
  };

  const peopleLabel =
    people === "everyone"
      ? "Everyone"
      : people === "me"
        ? "Involving me"
        : (teammates.find(([id]) => String(id) === people)?.[1] ?? "Everyone");

  return (
    <div className="grid flex-1 grid-cols-[minmax(0,1fr)] lg:grid-cols-[380px_minmax(0,1fr)]">
      <aside className="border-b bg-neutral-50/40 lg:sticky lg:top-26 lg:h-[calc(100dvh-6.5rem)] xl:top-14 xl:h-[calc(100dvh-3.5rem)] lg:overflow-y-auto lg:border-r lg:border-b-0">
        <div className="flex flex-col gap-4 px-4 pt-6 pb-4 md:px-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Flags</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Sessions in {repo ? repoName(repo.remote) : "this repo"} whose
              edits overlap, caught before anyone opens a PR
            </p>
          </div>

          <div className="inline-flex self-start rounded-lg border bg-background p-0.5">
            {(["open", "closed"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-3.5 py-1 text-sm text-muted-foreground transition-colors",
                  tab === t && "bg-indigo-50 font-medium text-indigo-950",
                )}
              >
                {t === "open" ? "Open" : "Closed"}
                {t === "open" && openFlags.length > 0 && (
                  <span className="rounded-full bg-red-100 px-1.5 text-xs font-medium tabular-nums text-red-700">
                    {openFlags.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="justify-start gap-2 bg-background font-normal"
                >
                  <Users className="size-4 text-muted-foreground" />
                  <span className="truncate">{peopleLabel}</span>
                  <ChevronDown className="ml-auto size-3.5 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-48">
                <DropdownMenuRadioGroup
                  value={people}
                  onValueChange={(v) => setPeople(v as People)}
                >
                  <DropdownMenuRadioItem value="everyone">
                    Everyone
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="me">
                    Involving me
                  </DropdownMenuRadioItem>
                  {teammates.length > 0 && <DropdownMenuSeparator />}
                  {teammates.length > 0 && (
                    <DropdownMenuLabel className="text-xs text-muted-foreground">
                      Involving
                    </DropdownMenuLabel>
                  )}
                  {teammates.map(([id, name]) => (
                    <DropdownMenuRadioItem key={id} value={String(id)}>
                      {name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="justify-start gap-2 bg-background font-normal"
                >
                  <TriangleAlert className="size-4 text-muted-foreground" />
                  <span className="truncate">
                    {minSeverity === "low"
                      ? "Severity"
                      : minSeverity === "medium"
                        ? "Medium+"
                        : "High"}
                  </span>
                  <ChevronDown className="ml-auto size-3.5 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuRadioGroup
                  value={minSeverity}
                  onValueChange={(v) => setMinSeverity(v as Severity)}
                >
                  {SEVERITY_FILTERS.map((o) => (
                    <DropdownMenuRadioItem key={o.value} value={o.value}>
                      {o.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {tab === "closed" && closedError ? (
            <p role="alert" className="text-sm text-red-700">
              {closedError}{" "}
              <button
                className="underline"
                onClick={() => setAttempt((n) => n + 1)}
              >
                Try again
              </button>
            </p>
          ) : tab === "closed" && closed === null ? (
            <p className="px-1 text-sm text-muted-foreground">Loading…</p>
          ) : visible.length === 0 ? (
            <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              {source.length === 0
                ? tab === "open"
                  ? "No open flags."
                  : "No flags closed in the last week."
                : "No flags match these filters."}
            </p>
          ) : (
            <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto lg:max-h-none lg:overflow-visible">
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
                      now={now}
                      onClick={() => select(flag.id)}
                    />
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
        </div>
      </aside>

      <main
        ref={details}
        className="min-w-0 scroll-mt-28 px-4 py-6 xl:scroll-mt-16 md:px-8"
      >
        {linkError ? (
          <p role="alert" className="text-sm text-red-700">
            {linkError}
          </p>
        ) : selected ? (
          <FlagDetail key={selected.id} flag={selected} now={now} />
        ) : (
          <div className="flex h-full min-h-80 flex-col items-center justify-center text-center">
            <CheckCircle2 className="mb-3 size-8 text-green-500" />
            <p className="font-medium">
              {tab === "open" ? "No overlapping work" : "Nothing selected"}
            </p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              When two open sessions edit the same file, Overlap flags it here
              and alerts both developers.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

function PersonName({ side }: { side: FlagSide }) {
  const { me, colorFor } = useBoard();
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: colorFor(side.user_id) }}
      />
      <span className="truncate">
        {side.user_name}
        {side.user_id === me?.id && (
          <span className="text-muted-foreground"> (You)</span>
        )}
      </span>
    </span>
  );
}

function FlagRow({
  flag,
  active,
  now,
  onClick,
}: {
  flag: FlagInfo;
  active: boolean;
  now: number;
  onClick: () => void;
}) {
  const style = SEVERITY_STYLE[flag.severity];
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full flex-col gap-1.5 rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/30",
        active && "border-indigo-200 bg-indigo-50/60 hover:bg-indigo-50/60",
      )}
    >
      <span className="font-semibold">{flag.title}</span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {flag.sides.map((s) => (
          <PersonName key={s.session_id} side={s} />
        ))}
      </span>
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span
          className={cn(
            "rounded-md px-1.5 py-0.5 font-medium ring-1 ring-inset",
            style.badge,
          )}
        >
          {style.label}
        </span>
        · {flag.files.length} {flag.files.length === 1 ? "file" : "files"} ·{" "}
        {timeAgo(flag.updated_at, now)}
        {flag.status === "landed" && (
          <span className="ml-auto rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
            Landed
          </span>
        )}
        {flag.closed_reason && (
          <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium">
            {CLOSED_REASON[flag.closed_reason]}
          </span>
        )}
      </span>
    </button>
  );
}

function FlagDetail({ flag, now }: { flag: FlagInfo; now: number }) {
  const { orgId } = useBoard();
  const landed = landedSides(flag);
  const [dismissing, setDismissing] = useState(false);
  const isClosed = flag.status === "closed";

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
    <motion.article
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="flex max-w-5xl flex-col gap-8"
    >
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={flag.severity} />
          <span className="inline-flex h-6 items-center rounded-md bg-muted px-2 text-xs font-medium text-muted-foreground">
            {isClosed
              ? `Closed · ${CLOSED_REASON[flag.closed_reason ?? ""] ?? "closed"}`
              : flag.status === "landed"
                ? "Landed"
                : "Open"}
          </span>
          {!isClosed && (
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={dismissFlag}
              disabled={dismissing}
              title="Close this flag: the overlap is fine"
            >
              <X className="size-3.5" /> Dismiss
            </Button>
          )}
        </div>
        <div>
          <h2 className="text-3xl font-semibold tracking-tight text-balance">
            {flag.title}
          </h2>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Flagged {timeAgo(flag.created_at, now)}
            {timeAgo(flag.updated_at, now) !== timeAgo(flag.created_at, now) &&
              ` · updated ${timeAgo(flag.updated_at, now)}`}
          </p>
        </div>
      </header>

      {landed && !isClosed && (
        <div className="-mt-3 flex items-start gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm">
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

      <section className="-mt-2">
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <Sparkles className="size-[18px] text-indigo-500" />
          <h3 className="font-semibold">Analyst</h3>
          <span className="text-xs text-muted-foreground">
            {analystLabel(flag.analyst)}
          </span>
        </div>
        <p className="max-w-3xl text-[15px] leading-7 text-foreground/80">
          <CodeText text={flag.explanation} />
        </p>
      </section>

      <section>
        <h3 className="mb-3 text-lg font-semibold">Compared turns</h3>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
          {flag.sides.map((side) => (
            <SideCard key={side.session_id} side={side} />
          ))}
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-lg font-semibold">Shared files</h3>
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {flag.files.map((path) => (
            <FileRow
              key={path}
              path={path}
              note={flag.file_notes[path]}
              sides={flag.sides}
            />
          ))}
        </ul>
      </section>

      <div>
        <Button
          variant="outline"
          size="lg"
          className="gap-2"
          onClick={() =>
            askVenn(
              `Tell me about [flag ${flag.id}] (${flag.title}). What is each person doing, how risky is it, and what should we do next?`,
            )
          }
        >
          <Venn size={30} still />
          Ask Venn about this flag
        </Button>
      </div>
    </motion.article>
  );
}

function SideCard({ side }: { side: FlagSide }) {
  const { orgId, sessions } = useBoard();
  const live = sessions.find((s) => s.id === side.session_id);

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 font-semibold">
          <PersonName side={side} />
        </span>
        <span className="ml-auto inline-flex min-w-0 items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs text-muted-foreground">
          <GitBranch className="size-3.5 shrink-0" />
          <span className="truncate">{side.branch ?? "detached"}</span>
        </span>
      </div>
      <p className="text-[15px] leading-7">
        <CodeText text={side.goal || "Untitled turn"} />
      </p>
      {side.summary && (
        <p className="border-l-2 pl-3 text-sm leading-6 text-muted-foreground">
          <CodeText text={side.summary} />
        </p>
      )}
      <div className="mt-auto flex items-center gap-2">
        <Link
          href={`/orgs/${orgId}/sessions/${side.session_id}?turn=${side.turn_id}`}
          className="-ml-2 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-indigo-700 hover:bg-indigo-50"
        >
          <History className="size-4" /> Replay turn
        </Link>
        {live && <ActivityPill activity={live.activity} className="ml-auto" />}
      </div>
    </div>
  );
}

// Expandable: shows how each side touched the file, from the live session cards.
function FileRow({
  path,
  note,
  sides,
}: {
  path: string;
  note?: string;
  sides: FlagSide[];
}) {
  const { orgId, sessions } = useBoard();
  const [open, setOpen] = useState(false);
  const name = path.split("/").pop();
  const dir = path.slice(0, path.length - (name?.length ?? 0));

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-3 text-left transition-colors hover:bg-muted/30 md:grid-cols-[auto_minmax(0,16rem)_minmax(0,1fr)_auto]"
      >
        <File className="size-4 text-muted-foreground" />
        <span className="truncate font-medium" title={path}>
          <span className="text-muted-foreground">{dir}</span>
          {name}
        </span>
        <span className="col-start-2 row-start-2 text-sm text-muted-foreground md:col-start-3 md:row-start-1">
          {note ?? "Edited in both sessions."}
        </span>
        <ChevronRight
          className={cn(
            "col-start-3 row-start-1 size-4 text-muted-foreground transition-transform md:col-start-4",
            open && "rotate-90",
          )}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <ul className="flex flex-col gap-2 bg-muted/30 px-4 py-3 pl-11 text-sm">
              {sides.map((side) => {
                const session = sessions.find((s) => s.id === side.session_id);
                const total = session?.files.find((f) => f.path === path);
                const turn = session?.turns.find((t) =>
                  t.files.some((f) => f.path === path),
                );
                return (
                  <li
                    key={side.session_id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1"
                  >
                    <PersonName side={side} />
                    <span className="text-muted-foreground">
                      {total
                        ? `${total.edits} ${total.edits === 1 ? "edit" : "edits"}, last ${timeAgo(total.last_at)}`
                        : "edited this file"}
                    </span>
                    <Link
                      href={`/orgs/${orgId}/sessions/${side.session_id}?turn=${turn?.id ?? side.turn_id}`}
                      className="ml-auto text-indigo-700 hover:underline"
                    >
                      Replay
                    </Link>
                  </li>
                );
              })}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

// Goals and summaries mention code: `backticks`, calls like Cart.add(), and file
// paths read better in monospace.
const CODE =
  /(`[^`]+`|\b[\w.]+\(\)|\b[\w-]+(?:\/[\w.-]+)+|\b\w+\.(?:py|ts|tsx|js|jsx|md|json|go|rb|css|html)\b)/g;

function CodeText({ text }: { text: string }) {
  return (
    <>
      {text.split(CODE).map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} className="font-mono text-[0.92em]">
            {part.replace(/^`|`$/g, "")}
          </code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}
