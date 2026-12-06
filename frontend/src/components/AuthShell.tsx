"use client";

import { useEffect, useState } from "react";

import Venn, { type VennMood } from "@/components/board/Venn";
import { cn } from "@/lib/utils";

// Shared frame for the signed-out and onboarding pages (login, register, org
// picker, invite): a dotted backdrop with one centered card.
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex flex-1 items-center justify-center bg-neutral-50/70 px-4 py-10 sm:py-16">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(var(--color-neutral-300)_1px,transparent_1px)] [background-size:22px_22px] opacity-60 [mask-image:linear-gradient(to_bottom,black,black_70%,transparent)]"
      />
      <div className="relative w-full max-w-[26rem]">{children}</div>
    </main>
  );
}

// The card: Venn on top, a heading and a line of copy, then the page's content.
export function AuthCard({
  title,
  subtitle,
  mood = "idle",
  className,
  children,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  mood?: VennMood;
  className?: string;
  children?: React.ReactNode;
}) {
  // Venn says hello (a double blink) just after the page appears
  const [greet, setGreet] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setGreet(1), 450);
    return () => clearTimeout(t);
  }, []);

  return (
    <div
      className={cn(
        "rounded-2xl border bg-card px-6 py-8 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)] sm:px-9 sm:py-9",
        className,
      )}
    >
      <div className="flex flex-col items-center text-center">
        <Venn size={84} mood={mood} greet={greet} className="mb-4" />
        <h1 className="text-[1.65rem] leading-tight font-semibold tracking-tight">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1.5 text-[15px] text-muted-foreground">{subtitle}</p>
        )}
      </div>
      {children && <div className="mt-7">{children}</div>}
    </div>
  );
}
