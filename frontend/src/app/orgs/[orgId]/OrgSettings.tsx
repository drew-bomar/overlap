"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
  api,
  ApiError,
  loginUrl,
  type Org,
  type Repo,
  type Token,
} from "@/lib/api";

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
  const [newToken, setNewToken] = useState("");
  const [inviteUrl, setInviteUrl] = useState("");
  const [error, setError] = useState("");

  const run = useCallback(async (action: () => Promise<void>) => {
    try {
      await action();
      setError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        window.location.assign(loginUrl());
      } else {
        setError((err as Error).message);
      }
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
      setNewToken(created.token);
      setTokens((prev) => [created, ...prev]);
    });

  const revokeToken = (id: number) =>
    run(async () => {
      await api(`${base}/tokens/${id}`, { method: "DELETE" });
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
    return <main className="p-6">{error || "Loading..."}</main>;
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-8 p-6">
      <h1 className="text-2xl font-semibold">{org.name}</h1>
      {error && <p className="text-red-600">{error}</p>}

      <section>
        <h2 className="mb-2 text-lg font-semibold">Repositories</h2>
        {repos.length === 0 ? (
          <p className="mb-2">No repos connected yet.</p>
        ) : (
          <ul className="mb-2 flex flex-col gap-1">
            {repos.map((repo) => (
              <li key={repo.id} className="flex items-center gap-3">
                <code>{repo.remote}</code>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => disconnectRepo(repo.id)}
                    className="text-sm underline"
                  >
                    Disconnect
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && (
          <form onSubmit={connectRepo} className="flex gap-2">
            <label htmlFor="remote" className="sr-only">
              Git remote URL
            </label>
            <input
              id="remote"
              name="remote"
              required
              placeholder="git@github.com:owner/repo.git"
              className="field flex-1"
            />
            <button type="submit" className="btn">
              Connect
            </button>
          </form>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Your API tokens</h2>
        <p className="mb-2 text-sm">
          Your agent hooks use a token to report activity to this org.
        </p>
        {newToken && (
          <div className="mb-3 flex flex-col gap-2 rounded border border-amber-400 p-3">
            <p className="text-sm font-semibold">
              Run this in a terminal to connect Claude Code on this machine. The
              token is only shown once.
            </p>
            <code className="break-all rounded bg-gray-100 p-2 text-sm dark:bg-gray-800">
              {installCommand(newToken)}
            </code>
            <button
              type="button"
              onClick={() =>
                navigator.clipboard.writeText(installCommand(newToken))
              }
              className="btn self-start"
            >
              Copy command
            </button>
          </div>
        )}
        <ul className="mb-2 flex flex-col gap-1">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center gap-3">
              <code>{t.prefix}…</code>
              {t.revoked_at ? (
                <span className="text-sm text-gray-500">revoked</span>
              ) : (
                <button
                  type="button"
                  onClick={() => revokeToken(t.id)}
                  className="text-sm underline"
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
        <button type="button" onClick={createToken} className="btn">
          Generate token
        </button>
      </section>

      {isAdmin && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Invite teammates</h2>
          {inviteUrl && (
            <p className="mb-2">
              Share this link (expires in 7 days):{" "}
              <code className="break-all">{inviteUrl}</code>
            </p>
          )}
          <button type="button" onClick={createInvite} className="btn">
            Create invite link
          </button>
        </section>
      )}
    </main>
  );
}
