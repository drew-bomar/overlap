"use client";

import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AuthCard, AuthShell } from "@/components/AuthShell";
import type { VennMood } from "@/components/board/Venn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, nextPath } from "@/lib/api";
import { cn } from "@/lib/utils";

type Field = "email" | "display_name" | "password";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

// Client-side checks so mistakes show inline before a round trip; the server
// validates again.
function check(field: Field, value: string, isRegister: boolean): string {
  const v = value.trim();
  if (field === "email") {
    if (!v) return "Enter your email.";
    if (!EMAIL.test(v)) return "That doesn't look like an email address.";
  }
  if (field === "display_name" && !v) return "Enter the name teammates see.";
  if (field === "password") {
    if (!value) return "Enter your password.";
    if (isRegister && value.length < MIN_PASSWORD)
      return `Use at least ${MIN_PASSWORD} characters.`;
  }
  return "";
}

export default function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const isRegister = mode === "register";
  const fields: Field[] = isRegister
    ? ["email", "display_name", "password"]
    : ["email", "password"];

  const [values, setValues] = useState<Record<Field, string>>({
    email: "",
    display_name: "",
    password: "",
  });
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [happy, setHappy] = useState(false);

  const errors = Object.fromEntries(
    fields.map((f) => [f, check(f, values[f], isRegister)]),
  ) as Record<Field, string>;
  const shown = (f: Field) => (touched[f] ? errors[f] : "");

  // Venn shuts his eyes while you type a hidden password
  const mood: VennMood = happy
    ? "happy"
    : passwordFocused && !showPassword
      ? "closed"
      : "idle";

  const otherPage = isRegister ? "/login" : "/register";

  // keep ?next=... so an invite link still works after switching pages
  function switchPage(e: React.MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    router.push(otherPage + window.location.search);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTouched(Object.fromEntries(fields.map((f) => [f, true])));
    const first = fields.find((f) => errors[f]);
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(`/auth/${mode}`, {
        method: "POST",
        body: Object.fromEntries(
          fields.map((f) => [
            f,
            f === "password" ? values[f] : values[f].trim(),
          ]),
        ),
      });
      setHappy(true); // shows while the next page loads; doesn't delay it
      // full page load so the header picks up the new login
      window.location.assign(nextPath());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const label = {
    email: "Email",
    display_name: "Display name",
    password: "Password",
  };

  return (
    <AuthShell>
      <AuthCard
        title={isRegister ? "Create an account" : "Welcome back"}
        subtitle={
          isRegister
            ? "Get started with Overlap."
            : "Log in to your team board."
        }
        mood={mood}
      >
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {fields.map((f) => (
            <div key={f} className="flex flex-col gap-1.5">
              <label htmlFor={f} className="text-sm font-medium">
                {label[f]}
              </label>
              <div className="relative">
                <Input
                  id={f}
                  name={f}
                  type={
                    f === "password"
                      ? showPassword
                        ? "text"
                        : "password"
                      : f === "email"
                        ? "email"
                        : "text"
                  }
                  value={values[f]}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, [f]: e.target.value }))
                  }
                  onFocus={() => f === "password" && setPasswordFocused(true)}
                  onBlur={() => {
                    if (f === "password") setPasswordFocused(false);
                    if (values[f]) setTouched((t) => ({ ...t, [f]: true }));
                  }}
                  autoComplete={
                    f === "email"
                      ? "email"
                      : f === "display_name"
                        ? "nickname"
                        : isRegister
                          ? "new-password"
                          : "current-password"
                  }
                  autoFocus={f === "email"}
                  maxLength={f === "display_name" ? 100 : undefined}
                  placeholder={
                    f === "email"
                      ? "you@company.com"
                      : f === "display_name"
                        ? "Alex Chen"
                        : undefined
                  }
                  aria-invalid={!!shown(f)}
                  aria-describedby={
                    shown(f)
                      ? `${f}-error`
                      : f === "password" && isRegister
                        ? "password-hint"
                        : undefined
                  }
                  className={cn(
                    "h-11 px-3.5 text-[15px]",
                    f === "password" && "pr-11",
                  )}
                />
                {f === "password" && (
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? (
                      <EyeOff className="size-[18px]" />
                    ) : (
                      <Eye className="size-[18px]" />
                    )}
                  </button>
                )}
              </div>
              {shown(f) ? (
                <p id={`${f}-error`} className="text-xs text-red-600">
                  {shown(f)}
                </p>
              ) : (
                f === "password" &&
                isRegister && (
                  <p
                    id="password-hint"
                    className="text-xs text-muted-foreground"
                  >
                    At least {MIN_PASSWORD} characters.
                  </p>
                )
              )}
            </div>
          ))}

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              {error}
            </p>
          )}

          <Button
            type="submit"
            disabled={busy}
            className="mt-1 h-11 w-full text-[15px]"
          >
            {busy && <Loader2 className="size-4 animate-spin" />}
            {busy
              ? isRegister
                ? "Creating account…"
                : "Logging in…"
              : isRegister
                ? "Create account"
                : "Log in"}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          {isRegister ? "Already have an account? " : "New to Overlap? "}
          <a
            href={otherPage}
            onClick={switchPage}
            className="font-medium text-indigo-700 hover:underline"
          >
            {isRegister ? "Log in" : "Create an account"}
          </a>
        </p>
      </AuthCard>
    </AuthShell>
  );
}
