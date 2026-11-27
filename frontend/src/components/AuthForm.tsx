"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { api, nextPath } from "@/lib/api";

export default function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isRegister = mode === "register";

  const otherPage = isRegister ? "/login" : "/register";

  // keep ?next=... so an invite link still works after switching pages
  function switchPage(e: React.MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    router.push(otherPage + window.location.search);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(e.currentTarget);
    try {
      await api(`/auth/${mode}`, {
        method: "POST",
        body: Object.fromEntries(form),
      });
      // full page load so the header picks up the new login
      window.location.assign(nextPath());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-sm p-6">
      <h1 className="mb-4 text-2xl font-semibold">
        {isRegister ? "Create an account" : "Log in"}
      </h1>
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          Email
          <input name="email" type="email" required className="field" />
        </label>
        {isRegister && (
          <label className="flex flex-col gap-1">
            Display name
            <input
              name="display_name"
              required
              maxLength={100}
              className="field"
            />
          </label>
        )}
        <label className="flex flex-col gap-1">
          Password
          <input
            name="password"
            type="password"
            required
            minLength={isRegister ? 8 : undefined}
            autoComplete={isRegister ? "new-password" : "current-password"}
            className="field"
          />
        </label>
        {error && <p className="text-red-600">{error}</p>}
        <button type="submit" disabled={busy} className="btn">
          {isRegister ? "Register" : "Log in"}
        </button>
      </form>
      <p className="mt-4 text-sm">
        {isRegister ? "Already have an account? " : "New here? "}
        <a href={otherPage} onClick={switchPage} className="underline">
          {isRegister ? "Log in" : "Register"}
        </a>
      </p>
    </main>
  );
}
