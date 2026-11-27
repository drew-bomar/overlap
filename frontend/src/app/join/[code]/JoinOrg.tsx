"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { api, ApiError, loginUrl } from "@/lib/api";

type Preview = { org_id: number; org_name: string };

export default function JoinOrg() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");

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
    try {
      const joined = await api<Preview>(`/invites/${code}/accept`, {
        method: "POST",
      });
      router.push(`/orgs/${joined.org_id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="mx-auto w-full max-w-sm p-6">
      {error ? (
        <p className="text-red-600">{error}</p>
      ) : !preview ? (
        <p>Loading...</p>
      ) : (
        <>
          <h1 className="mb-4 text-2xl font-semibold">
            Join {preview.org_name}?
          </h1>
          <button type="button" onClick={accept} className="btn">
            Join organization
          </button>
        </>
      )}
    </main>
  );
}
