"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { AuthCard, AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/button";
import { api, ApiError, loginUrl } from "@/lib/api";

type Preview = { org_id: number; org_name: string };

export default function JoinOrg() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [joining, setJoining] = useState(false);
  const [happy, setHappy] = useState(false);

  useEffect(() => {
    api<Preview>(`/invites/${code}`)
      .then(setPreview)
      .catch((err) => {
        // not logged in yet: log in (or register), then come back here
        if (err instanceof ApiError && err.status === 401) {
          window.location.assign(loginUrl());
        } else {
          setError(err.message);
        }
      });
  }, [code]);

  async function accept() {
    setJoining(true);
    try {
      const joined = await api<Preview>(`/invites/${code}/accept`, {
        method: "POST",
      });
      setHappy(true);
      router.push(`/orgs/${joined.org_id}`);
    } catch (err) {
      setError((err as Error).message);
      setJoining(false);
    }
  }

  if (error) {
    return (
      <AuthShell>
        <AuthCard
          title="This invite didn't work"
          subtitle={error}
          mood="focused"
        >
          <Button asChild variant="outline" className="h-11 w-full">
            <Link href="/">Go to your organizations</Link>
          </Button>
        </AuthCard>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <AuthCard
        title={preview ? `Join ${preview.org_name}` : "Checking your invite…"}
        subtitle={
          preview
            ? "You'll see your teammates' agent sessions on a shared board."
            : undefined
        }
        mood={happy ? "happy" : "idle"}
      >
        {preview && (
          <Button
            onClick={accept}
            disabled={joining}
            className="h-11 w-full text-[15px]"
          >
            {joining && <Loader2 className="size-4 animate-spin" />}
            {joining ? "Joining…" : "Join organization"}
          </Button>
        )}
      </AuthCard>
    </AuthShell>
  );
}
