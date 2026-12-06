"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import Logo from "@/components/Logo";
import { api, type User } from "@/lib/api";

export default function NavBar() {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    api<User>("/auth/me")
      .then(setUser)
      .catch(() => setUser(null));
  }, []);

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    setUser(null);
    router.push("/login");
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
          <span className="hidden sm:inline">{user.display_name}</span>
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
