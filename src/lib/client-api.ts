export type ApiEnvelope<T> = { ok: true; data: T } | { ok: false; error: string; details?: unknown };

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const payload = (await response.json()) as ApiEnvelope<T>;
  if (!payload.ok) {
    const details = "details" in payload ? payload.details : undefined;
    throw new Error(details ? `${payload.error}: ${JSON.stringify(details)}` : payload.error);
  }
  return payload.data;
}
