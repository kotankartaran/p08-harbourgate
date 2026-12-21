/** Types and fetch helpers for the app tier API (served at /api/* through Nginx). */

export type CheckStatus = "PASS" | "FAIL";

export type CheckResult = {
  id: string;
  name: string;
  status: CheckStatus;
  evidence: string;
  proves: string;
  ms: number;
};

export type RunResponse = {
  run_id: string;
  started: string;
  finished: string;
  passed: number;
  failed: number;
  results: CheckResult[];
};

export type HistoryResponse = {
  runs: { run_id: string; time: string; passed: number; failed: number }[];
};

export type StatusResponse = {
  service: string;
  tier: string;
  private_ip: string;
  instance_id: string;
  az: string;
  time: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = 8000, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`/api${path}`, { ...rest, signal: controller.signal, cache: "no-store" });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body */
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      if (body && typeof body === "object" && "error" in body) msg = String((body as { error: unknown }).error);
      throw new ApiError(msg, res.status);
    }
    return body as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e instanceof DOMException && e.name === "AbortError") throw new ApiError("App tier did not answer in time");
    throw new ApiError("App tier unreachable");
  } finally {
    clearTimeout(timer);
  }
}
