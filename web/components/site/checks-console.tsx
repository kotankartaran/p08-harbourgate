"use client";

import { useCallback, useEffect, useState } from "react";
import { IconPlayerPlay, IconLoader2, IconAlertTriangle, IconRefresh } from "@tabler/icons-react";
import { Terminal } from "@/components/ui/terminal";
import { Card, StatusPill } from "@/components/site/section";
import { CHECK_PORT } from "@/lib/project";
import { api, ApiError, type HistoryResponse, type RunResponse } from "@/lib/api";

/** The nine checks the app tier runs (same order and ids as app-tier/app.py). */
export const CHECKS = [
  { id: "reached_via_web", name: "Reached only through the web tier" },
  { id: "no_public_ip", name: "No public IP on the app server" },
  { id: "no_internet_ip", name: "No internet access (by IP)" },
  { id: "no_internet_dns", name: "No internet access (by name)" },
  { id: "imdsv2_required", name: "IMDSv2 required" },
  { id: "iam_role", name: "Correct IAM role attached" },
  { id: "s3_read", name: "S3 read through the gateway endpoint" },
  { id: "s3_write_denied", name: "S3 write denied (least privilege)" },
  { id: "listening_ports", name: "Only expected ports listening" },
] as const;

type State = { kind: "idle" } | { kind: "running" } | { kind: "done"; run: RunResponse } | { kind: "error"; message: string };

function seconds(run: RunResponse) {
  const ms = new Date(run.finished).getTime() - new Date(run.started).getTime();
  return Number.isFinite(ms) ? (ms / 1000).toFixed(1) : "–";
}

export function ChecksConsole() {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [lastRun, setLastRun] = useState<RunResponse | null>(null);
  const [history, setHistory] = useState<HistoryResponse["runs"]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadHistory = useCallback(() => {
    api<HistoryResponse>("/checks/history", { timeoutMs: 5000 })
      .then((h) => {
        setHistory(h.runs);
        setHistoryError(null);
      })
      .catch((e: ApiError) => setHistoryError(e.message));
  }, []);

  useEffect(() => {
    loadHistory();
    api<RunResponse>("/checks/latest", { timeoutMs: 5000 })
      .then((run) => {
        setLastRun((r) => r ?? run);
        setState((s) => (s.kind === "idle" ? { kind: "done", run } : s));
      })
      .catch(() => {
        /* no previous run, or app tier down: stay idle */
      });
  }, [loadHistory]);

  const run = async () => {
    setState({ kind: "running" });
    try {
      const result = await api<RunResponse>("/checks/run", { method: "POST", timeoutMs: 60000 });
      setState({ kind: "done", run: result });
      setLastRun(result);
      loadHistory();
    } catch (e) {
      const err = e as ApiError;
      const message =
        err.status === 429
          ? "Rate limit: checks can run twice a minute. Wait a few seconds and try again."
          : err.status === 409
            ? "A run is already in progress on the server. Try again in a moment."
            : err.message;
      setState({ kind: "error", message });
    }
  };

  const shownRun = state.kind === "done" ? state.run : lastRun;
  const results = shownRun ? shownRun.results : null;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-wrap items-center gap-4">
          <button
            onClick={run}
            disabled={state.kind === "running"}
            className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-accent/30 transition hover:opacity-90 disabled:opacity-60 dark:text-ink"
          >
            {state.kind === "running" ? <IconLoader2 size={18} className="animate-spin" /> : <IconPlayerPlay size={18} />}
            {state.kind === "running" ? "Inspecting the harbour…" : "Run inspection"}
          </button>
          <div className="text-sm">
            {state.kind === "done" && (
              <p>
                <span className={state.run.failed === 0 ? "font-semibold text-emerald-600 dark:text-emerald-400" : "font-semibold text-rose-600 dark:text-rose-400"}>
                  {state.run.passed} / {state.run.passed + state.run.failed} passed
                </span>{" "}
                <span className="text-neutral-500">
                  · {seconds(state.run)} s · run {state.run.run_id} · {new Date(state.run.started).toLocaleString()}
                </span>
              </p>
            )}
            {state.kind === "idle" && <p className="text-neutral-500">Runs nine tests inside the private app server and reports the evidence.</p>}
            {state.kind === "running" && <p className="text-neutral-500">The app server is testing itself. This takes about 15 seconds.</p>}
            {state.kind === "error" && (
              <p className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                <IconAlertTriangle size={16} /> {state.message}{lastRun ? " Showing the previous run below." : ""}
              </p>
            )}
          </div>
        </div>
      </Card>

      <div className="overflow-hidden rounded-2xl border border-neutral-200 dark:border-white/10">
        <table className="w-full text-left text-sm">
          <thead className="bg-neutral-50 text-neutral-600 dark:bg-white/5 dark:text-neutral-400">
            <tr>
              <th className="px-4 py-3 font-medium">#</th>
              <th className="px-4 py-3 font-medium">Check</th>
              <th className="px-4 py-3 font-medium">Result</th>
              <th className="hidden px-4 py-3 font-medium md:table-cell">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {CHECKS.map((c, i) => {
              const r = results?.find((x) => x.id === c.id);
              return (
                <tr key={c.id} className="border-t border-neutral-200 align-top dark:border-white/10">
                  <td className="px-4 py-3 font-mono text-neutral-500">{i + 1}</td>
                  <td className="px-4 py-3">
                    <p className="font-medium">{c.name}</p>
                    <p className="mt-0.5 text-[11px] uppercase tracking-[0.1em] text-accent">{CHECK_PORT[c.id]}</p>
                    {r && <p className="mt-0.5 text-xs text-neutral-500">Proves: {r.proves}</p>}
                    {r && <p className="mt-1 font-mono text-xs text-neutral-600 md:hidden dark:text-neutral-400">{r.evidence}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {state.kind === "running" ? (
                      <IconLoader2 size={16} className="animate-spin text-neutral-400" />
                    ) : r ? (
                      <div className="flex flex-col gap-1">
                        <StatusPill status={r.status} />
                        <span className="font-mono text-[11px] text-neutral-500">{r.ms} ms</span>
                      </div>
                    ) : (
                      <StatusPill status="PENDING" />
                    )}
                  </td>
                  <td className="hidden px-4 py-3 font-mono text-xs text-neutral-600 md:table-cell dark:text-neutral-400">
                    {r?.evidence ?? "–"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {state.kind === "done" && (
        <div>
          <p className="mb-3 text-sm font-medium text-neutral-600 dark:text-neutral-400">Replay of this run</p>
          <Terminal
            key={state.run.run_id}
            username="harbourmaster@clearance-engine"
            commands={state.run.results.map((r, i) => `inspect ${i + 1}: ${r.name}`)}
            outputs={Object.fromEntries(
              state.run.results.map((r, i) => [i, [r.evidence, `${r.status === "PASS" ? "✔ PASS" : "✖ FAIL"} · ${r.proves}`]]),
            )}
            typingSpeed={18}
            delayBetweenCommands={350}
            enableSound={false}
          />
        </div>
      )}

      <Card>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold">Run history</h3>
          <button onClick={loadHistory} className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white">
            <IconRefresh size={14} /> Refresh
          </button>
        </div>
        {historyError ? (
          <p className="text-sm text-neutral-500">History unavailable: {historyError}.</p>
        ) : history.length === 0 ? (
          <p className="text-sm text-neutral-500">No inspections yet. Click Run inspection.</p>
        ) : (
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-white/10">
            {history.map((h) => (
              <li key={h.run_id} className="flex items-center justify-between py-2">
                <span className="font-mono text-xs text-neutral-500">{new Date(h.time).toLocaleString()}</span>
                <span className="font-mono text-xs">run {h.run_id}</span>
                <StatusPill status={h.failed === 0 ? "PASS" : "FAIL"} />
                <span className="font-mono text-xs">
                  {h.passed}/{h.passed + h.failed}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
