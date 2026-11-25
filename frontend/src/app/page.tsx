"use client";

import { useEffect, useState } from "react";

export default function Home() {
  const [status, setStatus] = useState("checking...");

  useEffect(() => {
    fetch("/api/health")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) =>
        setStatus(`backend ${data.status}, database ${data.database}`),
      )
      .catch(() => setStatus("backend unreachable"));
  }, []);

  return (
    <main className="p-8">
      <h1 className="text-2xl font-semibold">Overlap</h1>
      <p>{status}</p>
    </main>
  );
}
