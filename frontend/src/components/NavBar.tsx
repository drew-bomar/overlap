"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import Logo from "@/components/Logo";
import { api, type User } from "@/lib/api";

export default function NavBar() {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const loggedOut = () => {
      controller.abort();
      setUser(null);
    };
    window.addEventListener("overlap:logout", loggedOut);
    api<User>("/auth/me", { signal: controller.signal })
      .then((me) => {
        if (!controller.signal.aborted) setUser(me);
      })
      .catch(() => {
        if (!controller.signal.aborted) setUser(null);
      });
    return () => {
      controller.abort();
      window.removeEventListener("overlap:logout", loggedOut);
    };
  }, []);

  async function logout() {
    try {
      await api("/auth/logout", { method: "POST" });
      window.dispatchEvent(new Event("overlap:logout"));
      router.replace("/login");
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  // org pages have their own header (OrgHeader) with repo picker and tabs
  if (pathname.startsWith("/orgs/")) return null;

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/95 px-4 backdrop-blur md:px-6">
      <Link href="/" className="flex items-center gap-2">
        <Logo />
        <span className="text-[15px] font-semibold tracking-tight">
          Overlap
        </span>
      </Link>
      {user && (
        <div className="flex items-center gap-3 text-sm">
          <span className="flex size-7 items-center justify-center rounded-full bg-muted text-xs font-semibold uppercase">
            {user.display_name.slice(0, 1)}
          </span>
          <span
            className="hidden max-w-48 truncate sm:inline"
            title={user.display_name}
          >
            {user.display_name}
          </span>
          <button
            type="button"
            onClick={logout}
            className="ml-1 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Log out
          </button>
        </div>
      )}
    </header>
  );
}
