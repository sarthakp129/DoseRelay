export type User = {
  id: string;
  login: string;
  role: "RESIDENT" | "STAFF" | "OPERATOR" | "ADMIN";
};
export type Drive = {
  id: string;
  name: string;
  district: string;
  location: string;
  pin?: string;
  active?: boolean;
  address?: string;
  capacity: number;
  starts_at: string;
  remaining: number;
  open: boolean;
  published_at: string | null;
};
export type Entry = {
  id: string;
  drive_id: string;
  state: string;
  name: string;
  position: number | null;
  expires_at: string | null;
  starts_at: string;
};
export type Message = {
  id: string;
  name: string;
  to_state: string;
  changed_at: string;
};

export class ApiError extends Error {
  constructor(public status: number) {
    super(
      (
        {
          401: "Please sign in with a valid demo account.",
          403: "Access denied. Refresh and sign in again.",
          409: "This appointment or drive has changed. Refresh to see its current status.",
          422: "Check the booking window and drive times.",
          400: "Please check your details.",
          429: "Too many requests. Wait a minute before trying again.",
        } as Record<number, string>
      )[status] ??
        "Could not reach the service. Check your connection and retry.",
    );
  }
}

export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
  key?: string,
  options?: { onCursor?: (cursor: string | null) => void; timeout?: number },
): Promise<T> {
  const headers = new Headers();
  if (method !== "GET")
    headers.set("X-CSRF-TOKEN", (await api<{ token: string }>("/csrf")).token);
  if (key) headers.set("Idempotency-Key", key);
  if (data && !(data instanceof URLSearchParams))
    headers.set("Content-Type", "application/json");
  const res = await fetch("/api/v1" + path, {
    method,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(options?.timeout ?? 15000),
    body: data instanceof URLSearchParams ? data : JSON.stringify(data),
  });
  if (!res.ok) throw new ApiError(res.status);
  options?.onCursor?.(res.headers.get("X-Next-Cursor"));
  return res.status === 204 ? (undefined as T) : res.json();
}

export const date = (value: string) =>
  new Date(value).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " IST";
