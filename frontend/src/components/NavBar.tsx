"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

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
    <header className="flex items-center justify-between border-b px-6 py-3">
      <Link href="/" className="font-semibold">
        Overlap
      </Link>
      {user && (
        <div className="flex items-center gap-4 text-sm">
          <span>{user.display_name}</span>
          <button type="button" onClick={logout} className="underline">
            Log out
          </button>
        </div>
      )}
    </header>
  );
}
