"use client";

import {
  Check,
  ChevronRight,
  Copy,
  FolderGit2,
  KeyRound,
  Terminal,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  api,
  ApiError,
  loginUrl,
  type Org,
  type Repo,
  type Token,
} from "@/lib/api";
import { cn } from "@/lib/utils";

// One-line setup: downloads the installer from this server and runs it with the new token.
function installCommand(token: string) {
  const origin = window.location.origin;
  return `curl -fsSL ${origin}/api/agent-kit/install.py | python3 - --url ${origin} --token ${token}`;
}

export default function OrgSettings() {
  const { orgId } = useParams<{ orgId: string }>();
  const base = `/orgs/${orgId}`;

  const [org, setOrg] = useState<Org | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [tokens, setTokens] = useState<Token[]>([]);
  // the full token exists only in this response; the server keeps a hash
  const [newToken, setNewToken] = useState<{ id: number; token: string }>();
  const [inviteUrl, setInviteUrl] = useState("");
  const [showRevoked, setShowRevoked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      setError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        window.location.assign(loginUrl());
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    async function load() {
      const orgs = await api<Org[]>("/orgs");
      const found = orgs.find((o) => String(o.id) === orgId);
      if (!found) throw new Error("Organization not found");
      const [repoList, tokenList] = await Promise.all([
        api<Repo[]>(`${base}/repos`),
        api<Token[]>(`${base}/tokens`),
      ]);
      setOrg(found);
      setRepos(repoList);
      setTokens(tokenList);
    }
    load().catch((err) => {
      if (err instanceof ApiError && err.status === 401) {
        window.location.assign(loginUrl());
      } else {
        setError(err.message);
      }
    });
  }, [base, orgId]);

  const isAdmin = org?.role === "admin";
  const active = tokens.filter((t) => !t.revoked_at);
  const revoked = tokens.filter((t) => t.revoked_at);

  const createInvite = () =>
    run(async () => {
      const invite = await api<{ code: string }>(`${base}/invites`, {
        method: "POST",
      });
      setInviteUrl(`${window.location.origin}/join/${invite.code}`);
    });

  const createToken = () =>
    run(async () => {
      const created = await api<Token & { token: string }>(`${base}/tokens`, {
        method: "POST",
      });
      setNewToken({ id: created.id, token: created.token });
      setTokens((prev) => [created, ...prev]);
    });

  const revokeToken = (id: number) =>
    run(async () => {
      await api(`${base}/tokens/${id}`, { method: "DELETE" });
      if (newToken?.id === id) setNewToken(undefined);
      setTokens(await api<Token[]>(`${base}/tokens`));
    });

  const connectRepo = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    const remote = new FormData(formEl).get("remote");
    run(async () => {
      const repo = await api<Repo>(`${base}/repos`, {
        method: "POST",
        body: { remote },
      });
      setRepos((prev) => [...prev, repo]);
      formEl.reset();
    });
  };

  const disconnectRepo = (id: number) =>
    run(async () => {
      await api(`${base}/repos/${id}`, { method: "DELETE" });
      setRepos((prev) => prev.filter((r) => r.id !== id));
    });

  if (!org) {
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-10 text-sm text-muted-foreground md:px-8">
        {error || "Loading…"}
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 md:px-8 md:py-10">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="text-muted-foreground">
          Organization settings for{" "}
          <span className="font-medium break-words text-foreground">
            {org.name}
          </span>
          . These apply to every repository in the organization.
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800"
        >
          {error}
        </p>
      )}

      <Card
        icon={FolderGit2}
        title="Repositories"
        subtitle="Agent sessions in these repos show up on the board."
      >
        {repos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No repositories connected yet.
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {repos.map((repo) => (
              <li
                key={repo.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5"
              >
                <code className="min-w-0 flex-1 truncate font-mono text-sm">
                  {repo.remote}
                </code>
                {isAdmin && (
                  <Confirm
                    title="Disconnect this repository?"
                    body={`Disconnecting ${repo.remote} permanently deletes its recorded sessions, turns, and flags. Hooks will stop reporting until you reconnect it.`}
                    action="Disconnect"
                    onConfirm={() => disconnectRepo(repo.id)}
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      className="text-red-700 hover:bg-red-50 hover:text-red-800"
                    >
                      Disconnect
                    </Button>
                  </Confirm>
                )}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && (
          <form onSubmit={connectRepo} className="mt-4 flex gap-2">
            <label htmlFor="remote" className="sr-only">
              Git remote URL
            </label>
            <Input
              id="remote"
              name="remote"
              required
              autoComplete="off"
              placeholder="git@github.com:owner/repo.git"
              className="h-9 flex-1 font-mono text-sm"
            />
            <Button type="submit" className="h-9 px-4" disabled={busy}>
              Connect
            </Button>
          </form>
        )}
      </Card>

      <Card
        icon={KeyRound}
        title="Your API tokens"
        subtitle="Agent hooks use your token to report activity to this org."
        action={
          <Button onClick={createToken} disabled={busy} className="h-9 px-4">
            Generate token
          </Button>
        }
      >
        <AnimatePresence initial={false}>
          {newToken && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="mb-4 flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50/60 p-4">
                <p className="flex items-start gap-2 text-sm">
                  <Terminal className="mt-0.5 size-4 shrink-0 text-amber-700" />
                  <span>
                    <span className="font-medium">
                      Run this in a terminal to connect Claude Code on this
                      machine.
                    </span>{" "}
                    The token is only shown once; it disappears when you leave
                    this page.
                  </span>
                </p>
                <code className="rounded-md border bg-background p-3 font-mono text-xs leading-5 break-all">
                  {installCommand(newToken.token)}
                </code>
                <div className="flex items-center gap-2">
                  <CopyButton
                    text={installCommand(newToken.token)}
                    label="Copy command"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => setNewToken(undefined)}
                  >
                    <X className="size-3.5" /> Hide
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {active.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No active tokens. Generate one to connect your coding agent.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {active.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3">
                <code className="font-mono text-sm">{t.prefix}…</code>
                <span className="rounded-md bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 ring-1 ring-green-600/15 ring-inset">
                  Active
                </span>
                <span className="text-xs text-muted-foreground">
                  created {new Date(t.created_at).toLocaleDateString()}
                </span>
                {newToken?.id === t.id && (
                  <CopyButton
                    text={installCommand(newToken.token)}
                    label="Copy"
                    size="sm"
                  />
                )}
                <Confirm
                  title="Revoke this token?"
                  body={`Hooks using ${t.prefix}… will stop reporting immediately. You can generate a new token any time.`}
                  action="Revoke"
                  onConfirm={() => revokeToken(t.id)}
                >
                  <Button
                    variant="outline"
                    size="sm"
                    className="ml-auto border-red-200 text-red-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800 sm:ml-0"
                    disabled={busy}
                  >
                    Revoke
                  </Button>
                </Confirm>
              </li>
            ))}
          </ul>
        )}

        {revoked.length > 0 && (
          <div className="mt-4 border-t pt-3">
            <button
              type="button"
              onClick={() => setShowRevoked((s) => !s)}
              aria-expanded={showRevoked}
              className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
            >
              <ChevronRight
                className={cn(
                  "size-4 transition-transform",
                  showRevoked && "rotate-90",
                )}
              />
              Revoked tokens ({revoked.length})
            </button>
            <AnimatePresence initial={false}>
              {showRevoked && (
                <motion.ul
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="flex flex-col gap-1.5 overflow-hidden pt-2 pl-6"
                >
                  {revoked.map((t) => (
                    <li
                      key={t.id}
                      className="flex items-center gap-3 text-sm text-muted-foreground"
                    >
                      <code className="font-mono line-through decoration-muted-foreground/50">
                        {t.prefix}…
                      </code>
                      <span className="text-xs">
                        revoked{" "}
                        {new Date(t.revoked_at as string).toLocaleDateString()}
                      </span>
                    </li>
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>
        )}
      </Card>

      {isAdmin && (
        <Card
          icon={Users}
          title="Invite teammates"
          subtitle={inviteUrl ? undefined : "Anyone with the link can join."}
          action={
            <Button onClick={createInvite} disabled={busy} className="h-9 px-4">
              {inviteUrl ? "New link" : "Create invite link"}
            </Button>
          }
        >
          {inviteUrl && (
            <>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-3 py-2 font-mono text-sm">
                  {inviteUrl}
                </code>
                <CopyButton text={inviteUrl} label="Copy link" />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Expires in 7 days.
              </p>
            </>
          )}
        </Card>
      )}
    </main>
  );
}

function Card({
  icon: Icon,
  title,
  subtitle,
  action,
  children,
}: {
  icon: typeof Users;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-card p-5 md:p-6">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Icon className="mt-1 size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {subtitle && (
            <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
          )}
        </div>
        {action}
      </div>
      {children && <div className="mt-5">{children}</div>}
    </section>
  );
}

function Confirm({
  title,
  body,
  action,
  onConfirm,
  children,
}: {
  title: string;
  body: string;
  action: string;
  onConfirm: () => void;
  children: React.ReactNode;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className="bg-red-600 text-white hover:bg-red-700"
          >
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Copies text; shows a green "Copied" check for 2s (or "Copy failed") in the
// same footprint, so nothing around it shifts.
function CopyButton({
  text,
  label,
  size = "default",
}: {
  text: string;
  label: string;
  size?: "default" | "sm";
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  }

  const shown = {
    idle: { icon: Copy, text: label },
    copied: { icon: Check, text: "Copied" },
    failed: { icon: X, text: "Copy failed" },
  }[state];

  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      onClick={copy}
      aria-label={shown.text}
      aria-live="polite"
      className={cn(
        "relative",
        size === "default" && "h-9 px-3",
        state === "copied" &&
          "border-green-300 bg-green-50 text-green-700 hover:bg-green-50 hover:text-green-700",
        state === "failed" &&
          "border-red-200 bg-red-50 text-red-700 hover:bg-red-50 hover:text-red-700",
      )}
    >
      {/* every label rendered invisibly in one grid cell so the width never changes */}
      <span className="grid">
        {[label, "Copied", "Copy failed"].map((t) => (
          <span
            key={t}
            className="invisible col-start-1 row-start-1 flex items-center gap-1.5"
            aria-hidden
          >
            <Copy className="size-3.5" />
            {t}
          </span>
        ))}
        <span className="col-start-1 row-start-1 flex items-center justify-center gap-1.5">
          <shown.icon className="size-3.5" />
          {shown.text}
        </span>
      </span>
    </Button>
  );
}
