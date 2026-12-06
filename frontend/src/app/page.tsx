"use client";

import { ChevronRight, Loader2, Mail, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { AuthCard, AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError, type Org } from "@/lib/api";

export default function Home() {
  const router = useRouter();
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [happy, setHappy] = useState(false);

  useEffect(() => {
    api<Org[]>("/orgs")
      .then(setOrgs)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) setLoggedOut(true);
        else setError(err.message);
      });
  }, []);

  async function createOrg(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give your organization a name.");
      return;
    }
    setCreating(true);
    setError("");
    try {
      const org = await api<Org>("/orgs", {
        method: "POST",
        body: { name: name.trim() },
      });
      setHappy(true);
      router.push(`/orgs/${org.id}/settings`); // next step: connect a repo
    } catch (err) {
      setError((err as Error).message);
      setCreating(false);
    }
  }

  if (loggedOut) {
    return (
      <AuthShell>
        <AuthCard
          title="See every agent on your team"
          subtitle="Overlap shows what each teammate's coding agent is working on, and flags overlapping work before it becomes a merge conflict."
        >
          <div className="flex flex-col gap-2.5">
            <Button asChild className="h-11 w-full text-[15px]">
              <Link href="/register">Create an account</Link>
            </Button>
            <Button
              asChild
              variant="outline"
              className="h-11 w-full text-[15px]"
            >
              <Link href="/login">Log in</Link>
            </Button>
          </div>
        </AuthCard>
      </AuthShell>
    );
  }

  if (orgs === null) {
    return (
      <AuthShell>
        <AuthCard title="Your organizations" subtitle={error || "Loading…"} />
      </AuthShell>
    );
  }

  const first = orgs.length === 0;
  const form = (
    <form onSubmit={createOrg} noValidate className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="org-name" className="text-sm font-medium">
          Organization name
        </label>
        <Input
          id="org-name"
          name="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          autoComplete="organization"
          autoFocus={first || showCreate}
          placeholder="Acme Engineering"
          aria-invalid={!!error}
          aria-describedby={error ? "org-error" : undefined}
          className="h-11 px-3.5 text-[15px]"
        />
        {error && (
          <p id="org-error" className="text-xs text-red-600">
            {error}
          </p>
        )}
      </div>
      <Button
        type="submit"
        disabled={creating}
        className="h-11 w-full text-[15px]"
      >
        {creating && <Loader2 className="size-4 animate-spin" />}
        {creating ? "Creating…" : "Create organization"}
      </Button>
    </form>
  );

  return (
    <AuthShell>
      <AuthCard
        title="Your organizations"
        subtitle={
          first
            ? "Create your first organization to start a team board."
            : "Pick a team board to open."
        }
        mood={happy ? "happy" : "idle"}
      >
        {first ? (
          form
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {orgs.map((org) => (
                <li key={org.id}>
                  <Link
                    href={`/orgs/${org.id}`}
                    className="group flex items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors hover:border-indigo-200 hover:bg-indigo-50/50"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-sm font-semibold text-indigo-700 uppercase">
                      {org.name.slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {org.name}
                      </span>
                      <span className="block text-xs text-muted-foreground capitalize">
                        {org.role}
                      </span>
                    </span>
                    <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-5">
              {showCreate ? (
                form
              ) : (
                <Button
                  variant="outline"
                  className="h-10 w-full"
                  onClick={() => setShowCreate(true)}
                >
                  <Plus className="size-4" /> Create another organization
                </Button>
              )}
            </div>
          </>
        )}

        <div className="mt-6 flex items-start gap-3 border-t pt-5 text-sm text-muted-foreground">
          <Mail className="mt-0.5 size-4 shrink-0" />
          <p>Joining a team? Open the invite link your teammate sent you.</p>
        </div>
      </AuthCard>
    </AuthShell>
  );
}
