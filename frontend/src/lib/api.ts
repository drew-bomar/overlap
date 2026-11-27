export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// Every call goes to /api/*, which next.config.ts forwards to FastAPI.
export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: options.method ?? "GET",
    headers:
      options.body === undefined ? {} : { "Content-Type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail;
    // FastAPI validation errors come back as a list
    const message = Array.isArray(detail)
      ? detail.map((d: { msg: string }) => d.msg).join(", ")
      : (detail ?? `Request failed (${res.status})`);
    throw new ApiError(res.status, message);
  }
  return data as T;
}

export type User = { id: number; email: string; display_name: string };
export type Org = { id: number; name: string; role: "admin" | "member" };
export type Repo = { id: number; remote: string };
export type Token = {
  id: number;
  prefix: string;
  created_at: string;
  revoked_at: string | null;
};

// Send people back to the page they came from after logging in.
export function loginUrl(): string {
  const here = window.location.pathname + window.location.search;
  return `/login?next=${encodeURIComponent(here)}`;
}

export function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next");
  // only same-site paths, never "//evil.com"
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}
