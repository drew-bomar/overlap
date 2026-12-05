"use client";

import { ChevronDown, FolderGit2, LogOut, Settings, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import AskPanel from "@/components/board/AskPanel";
import { useBoard } from "@/components/board/BoardProvider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/api";
import { involves, repoName } from "@/lib/board";
import { cn } from "@/lib/utils";

export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 34 22"
      className={cn("h-5 w-auto", className)}
      aria-hidden
    >
      <circle cx="11" cy="11" r="10" fill="#4f46e5" />
      <circle cx="23" cy="11" r="10" fill="#16a34a" fillOpacity="0.85" />
    </svg>
  );
}

const STATUS_STYLE = {
  live: { dot: "bg-green-500", label: "Live" },
  connecting: { dot: "bg-amber-400", label: "Connecting" },
  offline: { dot: "bg-red-500", label: "Reconnecting" },
} as const;

export default function OrgHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { orgId, org, me, repos, repoId, setRepoId, sessions, flags, status } =
    useBoard();
  const base = `/orgs/${orgId}`;
  const repo = repos.find((r) => r.id === repoId);
  const online = new Set(
    sessions.filter((s) => s.status !== "ended").map((s) => s.user_id),
  ).size;

  const repoFlags = flags.filter((f) => f.repo_id === repoId);
  const tabs: {
    href: string;
    label: string;
    active: boolean;
    count?: number;
    urgent?: boolean;
  }[] = [
    { href: base, label: "Team board", active: pathname === base },
    {
      href: `${base}/sessions`,
      label: "Sessions",
      active: pathname.startsWith(`${base}/sessions`),
    },
    {
      href: `${base}/flags`,
      label: "Flags",
      active: pathname.startsWith(`${base}/flags`),
      count: repoFlags.length,
      urgent: repoFlags.some(
        (f) => f.severity === "high" || involves(f, me?.id),
      ),
    },
    {
      href: `${base}/settings`,
      label: "Settings",
      active: pathname.startsWith(`${base}/settings`),
    },
  ];

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.push("/login");
  }

  return (
    <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
      <div className="flex h-14 items-center gap-3 px-4 md:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <Logo />
          <span className="text-[15px] font-semibold tracking-tight">
            Overlap
          </span>
        </Link>
        <span className="hidden h-6 w-px bg-border sm:block" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="max-w-56 gap-2 font-medium"
            >
              <FolderGit2 className="size-4 text-muted-foreground" />
              <span className="truncate">
                {repo ? repoName(repo.remote) : "No repo"}
              </span>
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-64">
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              {org?.name ?? "Repositories"}
            </DropdownMenuLabel>
            {repos.map((r) => (
              <DropdownMenuItem key={r.id} onSelect={() => setRepoId(r.id)}>
                <FolderGit2 className="size-4" />
                <span className="flex-1 truncate">{repoName(r.remote)}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {r.remote.split("/").slice(-2, -1)[0]}
                </span>
              </DropdownMenuItem>
            ))}
            {repos.length === 0 && (
              <DropdownMenuItem asChild>
                <Link href={`${base}/settings`}>Connect a repository</Link>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <nav className="ml-2 hidden items-center gap-1 md:flex">
          {tabs.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground",
                tab.active && "bg-indigo-50 font-medium text-indigo-950",
              )}
            >
              {tab.label}
              {!!tab.count && (
                <span
                  className={cn(
                    "ml-1.5 rounded-full px-1.5 text-xs font-medium tabular-nums",
                    tab.urgent
                      ? "bg-red-100 text-red-700"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {tab.count}
                </span>
              )}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-4 text-sm">
          <AskPanel />
          <span className="flex items-center gap-2" title={`Board ${status}`}>
            <span className="relative flex size-2">
              {status === "live" && (
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-green-400 opacity-60" />
              )}
              <span
                className={cn(
                  "relative size-2 rounded-full",
                  STATUS_STYLE[status].dot,
                )}
              />
            </span>
            <span className="hidden sm:inline">
              {STATUS_STYLE[status].label}
            </span>
          </span>
          <span className="hidden h-6 w-px bg-border sm:block" />
          <span className="hidden items-center gap-1.5 text-muted-foreground sm:flex">
            <Users className="size-4" />
            <span className="tabular-nums text-foreground">{online}</span>{" "}
            online
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="gap-2 px-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-muted text-xs font-semibold uppercase">
                  {me?.display_name.slice(0, 1) ?? "?"}
                </span>
                <ChevronDown className="size-3.5 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuLabel>
                <div className="font-medium">{me?.display_name}</div>
                <div className="text-xs font-normal text-muted-foreground">
                  {me?.email}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/">Switch organization</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={`${base}/settings`}>
                  <Settings className="size-4" /> Settings
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={logout}>
                <LogOut className="size-4" /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* phones: the tabs get their own scrollable row */}
      <nav className="flex gap-1 overflow-x-auto px-4 pb-2 md:hidden">
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              "shrink-0 rounded-md px-3 py-1 text-sm text-muted-foreground",
              tab.active && "bg-indigo-50 font-medium text-indigo-950",
            )}
          >
            {tab.label}
            {!!tab.count && (
              <span
                className={cn(
                  "ml-1.5 rounded-full px-1.5 text-xs font-medium tabular-nums",
                  tab.urgent
                    ? "bg-red-100 text-red-700"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {tab.count}
              </span>
            )}
          </Link>
        ))}
      </nav>
    </header>
  );
}
