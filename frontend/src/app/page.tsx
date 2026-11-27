"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { api, ApiError, type Org } from "@/lib/api";

export default function Home() {
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const [error, setError] = useState("");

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
    const formEl = e.currentTarget;
    const name = new FormData(formEl).get("name");
    try {
      const org = await api<Org>("/orgs", { method: "POST", body: { name } });
      setOrgs((prev) => [...(prev ?? []), org]);
      formEl.reset();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (loggedOut) {
    return (
      <main className="mx-auto w-full max-w-xl p-6">
        <h1 className="mb-2 text-2xl font-semibold">Overlap</h1>
        <p className="mb-4">
          See what every coding agent on your team is doing.
        </p>
        <div className="flex gap-3">
          <Link href="/login" className="btn">
            Log in
          </Link>
          <Link href="/register" className="btn">
            Register
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-xl p-6">
      <h1 className="mb-4 text-2xl font-semibold">Your organizations</h1>
      {error && <p className="text-red-600">{error}</p>}
      {orgs === null ? (
        <p>Loading...</p>
      ) : orgs.length === 0 ? (
        <p className="mb-4">You are not in any organizations yet.</p>
      ) : (
        <ul className="mb-6 flex flex-col gap-2">
          {orgs.map((org) => (
            <li key={org.id}>
              <Link href={`/orgs/${org.id}`} className="underline">
                {org.name}
              </Link>{" "}
              <span className="text-sm text-gray-500">({org.role})</span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={createOrg} className="flex gap-2">
        <label htmlFor="org-name" className="sr-only">
          Organization name
        </label>
        <input
          id="org-name"
          name="name"
          required
          maxLength={100}
          placeholder="New organization name"
          className="field flex-1"
        />
        <button type="submit" className="btn">
          Create
        </button>
      </form>
    </main>
  );
}
