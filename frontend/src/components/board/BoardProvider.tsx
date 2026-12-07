"use client";

import { useParams, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { startBoardFeed, type LiveStatus } from "@/lib/live-feed";

import {
  api,
  ApiError,
  loginUrl,
  type Org,
  type Repo,
  type User,
} from "@/lib/api";
import {
  type BoardMessage,
  type BoardSnapshot,
  type EventInfo,
  type FlagInfo,
  involves,
  landedSides,
  type RepoFiles,
  type SessionCard,
} from "@/lib/board";

// one color per developer, assigned in order of user id so it stays stable
const PALETTE = [
  "#16a34a", // green
  "#4f46e5", // indigo
  "#d97706", // amber
  "#db2777", // pink
  "#0891b2", // cyan
  "#7c3aed", // violet
  "#ea580c", // orange
  "#0d9488", // teal
];

export type { LiveStatus } from "@/lib/live-feed";

type BoardContextValue = {
  orgId: number;
  org: Org | null;
  me: User | null;
  repos: Repo[];
  repoId: number | null;
  setRepoId: (id: number) => void;
  sessions: SessionCard[]; // the live board (open + recently ended), newest first
  events: EventInfo[]; // recent tool events, newest first
  flags: FlagInfo[]; // unclosed conflict flags, newest activity first
  flagsVersion: number;
  status: LiveStatus;
  colorFor: (userId: number) => string;
  filesVersion: Record<number, number>; // bumps when a repo's file list changes
  error: string;
};

const BoardContext = createContext<BoardContextValue | null>(null);

export function useBoard(): BoardContextValue {
  const value = useContext(BoardContext);
  if (!value) throw new Error("useBoard must be used inside BoardProvider");
  return value;
}

const MAX_EVENTS = 100;

// Dev server: the socket goes straight to FastAPI, since Next's dev proxy doesn't
// forward WebSockets. Production: Caddy serves /ws on the same host.
function socketUrl(orgId: number): string {
  const { protocol, hostname, host, port } = window.location;
  const scheme = protocol === "https:" ? "wss" : "ws";
  const target = port === "3000" ? `${hostname}:8000` : host;
  return `${scheme}://${target}/ws?org_id=${orgId}`;
}

export function BoardProvider({ children }: { children: React.ReactNode }) {
  const { orgId: orgParam } = useParams<{ orgId: string }>();
  return (
    <OrgBoard key={orgParam} orgId={Number(orgParam)}>
      {children}
    </OrgBoard>
  );
}

function OrgBoard({
  orgId,
  children,
}: {
  orgId: number;
  children: React.ReactNode;
}) {
  const [org, setOrg] = useState<Org | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [repoId, setRepoIdState] = useState<number | null>(null);
  const [sessions, setSessions] = useState<Map<number, SessionCard>>(new Map());
  const [events, setEvents] = useState<EventInfo[]>([]);
  const [flags, setFlags] = useState<Map<number, FlagInfo>>(new Map());
  const [flagsVersion, setFlagsVersion] = useState(0);
  const router = useRouter();
  const meRef = useRef<User | null>(null); // the socket handler reads who "me" is
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [filesVersion, setFilesVersion] = useState<Record<number, number>>({});
  const [error, setError] = useState("");
  const firstLoad = useRef(true);
  const knownSessions = useRef(new Set<number>()); // for "started a session" toasts
  const landedAlerts = useRef(new Set<number>()); // flags I've been told to pull for

  const fail = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      window.location.assign(loginUrl());
    } else {
      setError((err as Error).message);
    }
  }, []);

  const setRepoId = useCallback(
    (id: number) => {
      setRepoIdState(id);
      try {
        localStorage.setItem(`overlap:repo:${orgId}`, String(id));
      } catch {}
    },
    [orgId],
  );

  // live socket + snapshot, with seq-gap resync and reconnect
  useEffect(() => {
    function apply(message: BoardMessage) {
      if (message.type === "session.updated") {
        const card = message.data;
        if (!firstLoad.current && !knownSessions.current.has(card.id)) {
          toast(`${card.user_name} started a session`, {
            description: card.branch ? `on ${card.branch}` : undefined,
          });
        }
        knownSessions.current.add(card.id);
        setSessions((prev) => new Map(prev).set(card.id, card));
      } else if (message.type === "event.created") {
        setEvents((prev) => [message.data, ...prev].slice(0, MAX_EVENTS));
      } else if (message.type === "repo.files") {
        const id = message.data.repo_id;
        setFilesVersion((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
      } else if (
        message.type === "flag.created" ||
        message.type === "flag.updated"
      ) {
        const flag = message.data;
        setFlagsVersion((n) => n + 1);
        if (message.type === "flag.created") alertFlag(flag);
        else alertLanded(flag);
        setFlags((prev) => {
          const next = new Map(prev);
          if (flag.status === "closed") next.delete(flag.id);
          else next.set(flag.id, flag);
          return next;
        });
      }
    }

    // a targeted warning if I'm one of the two sides, a quieter team-wide note otherwise
    function alertFlag(flag: FlagInfo) {
      const me = meRef.current;
      const [a, b] = flag.sides;
      const file =
        flag.files[0] +
        (flag.files.length > 1 ? ` +${flag.files.length - 1}` : "");
      const action = {
        label: "View",
        onClick: () => router.push(`/orgs/${orgId}/flags?flag=${flag.id}`),
      };
      if (me && involves(flag, me.id)) {
        const other = a.user_id === me.id ? b : a;
        toast.warning(`Your work overlaps with ${other.user_name}`, {
          description: `${file} · ${flag.severity} severity`,
          action,
          duration: 10000,
        });
      } else {
        toast(`Overlap: ${a.user_name} & ${b.user_name}`, {
          description: file,
          action,
        });
      }
    }

    // tell the side that still has to pull, once, when the other side pushes
    function alertLanded(flag: FlagInfo) {
      const sides = landedSides(flag);
      const me = meRef.current;
      if (!sides || !me || sides.waiting.user_id !== me.id) return;
      if (landedAlerts.current.has(flag.id)) return;
      landedAlerts.current.add(flag.id);
      toast.warning(`${sides.pushed.user_name} pushed overlapping changes`, {
        description: `Pull or rebase before you push · ${flag.files.join(", ")}`,
        action: {
          label: "View",
          onClick: () => router.push(`/orgs/${orgId}/flags?flag=${flag.id}`),
        },
        duration: 15000,
      });
    }

    return startBoardFeed({
      url: socketUrl(orgId),
      snapshot: async (signal) => {
        const [snap, repoList, orgs, user] = await Promise.all([
          api<BoardSnapshot>(`/orgs/${orgId}/board`, { signal }),
          api<Repo[]>(`/orgs/${orgId}/repos`, { signal }),
          api<Org[]>("/orgs", { signal }),
          api<User>("/auth/me", { signal }),
        ]);
        const found = orgs.find((o) => o.id === orgId);
        if (!found) throw new Error("Organization not found");
        return { ...snap, repoList, org: found, user };
      },
      onSnapshot: (snap) => {
        setOrg(snap.org);
        setMe(snap.user);
        meRef.current = snap.user;
        setSessions(new Map(snap.sessions.map((s) => [s.id, s])));
        setFlags(new Map(snap.flags.map((f) => [f.id, f])));
        setFlagsVersion((n) => n + 1);
        setRepos(snap.repoList);
        setRepoIdState((current) => {
          if (snap.repoList.some((r) => r.id === current)) return current;
          let saved: number | null = null;
          try {
            saved =
              Number(localStorage.getItem(`overlap:repo:${orgId}`)) || null;
          } catch {}
          return (
            snap.repoList.find((r) => r.id === saved)?.id ??
            snap.repoList[0]?.id ??
            null
          );
        });
        // Reconnect may have missed repo.files; refetch maps as well as cards.
        setFilesVersion((prev) =>
          Object.fromEntries(
            snap.repoList.map((r) => [r.id, (prev[r.id] ?? 0) + 1]),
          ),
        );
        setEvents([]);
        setError("");
        snap.sessions.forEach((s) => knownSessions.current.add(s.id));
        firstLoad.current = false;
      },
      onMessage: apply,
      onStatus: setStatus,
      onError: fail,
      onDenied: (code) => {
        if (code === 4401) window.location.assign(loginUrl());
        else setError("Organization not found");
      },
    });
  }, [orgId, fail, router]);

  const sortedFlags = useMemo(
    () =>
      [...flags.values()].sort((a, b) =>
        b.updated_at.localeCompare(a.updated_at),
      ),
    [flags],
  );

  const sorted = useMemo(
    () =>
      [...sessions.values()].sort((a, b) =>
        b.last_event_at.localeCompare(a.last_event_at),
      ),
    [sessions],
  );

  const colorFor = useMemo(() => {
    const ids = [...new Set(sorted.map((s) => s.user_id))].sort(
      (a, b) => a - b,
    );
    const index = new Map(ids.map((id, i) => [id, i]));
    return (userId: number) =>
      PALETTE[(index.get(userId) ?? userId) % PALETTE.length];
  }, [sorted]);

  const value = useMemo(
    () => ({
      orgId,
      org,
      me,
      repos,
      repoId,
      setRepoId,
      sessions: sorted,
      events,
      flags: sortedFlags,
      flagsVersion,
      status,
      colorFor,
      filesVersion,
      error,
    }),
    [
      orgId,
      org,
      me,
      repos,
      repoId,
      setRepoId,
      sorted,
      events,
      sortedFlags,
      flagsVersion,
      status,
      colorFor,
      filesVersion,
      error,
    ],
  );

  return (
    <BoardContext.Provider value={value}>{children}</BoardContext.Provider>
  );
}

// The selected repo's tracked file list, refetched when a hook reports a change.
export function useRepoFiles(repoId: number | null): RepoFiles | null {
  const { orgId, filesVersion } = useBoard();
  const version = repoId ? (filesVersion[repoId] ?? 0) : 0;
  const [files, setFiles] = useState<RepoFiles | null>(null);

  useEffect(() => {
    if (!repoId) return;
    let cancelled = false;
    api<RepoFiles>(`/orgs/${orgId}/repos/${repoId}/files`)
      .then((data) => !cancelled && setFiles(data))
      .catch(() => !cancelled && setFiles(null));
    return () => {
      cancelled = true;
    };
  }, [orgId, repoId, version]);

  return files && files.repo_id === repoId ? files : null;
}

// Re-render every `ms` so "2m ago" labels stay fresh.
export function useNow(ms = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}
