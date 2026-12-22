"use client";

/**
 * Continuous compliance: the private server runs the nine checks on its own every
 * five minutes. If anyone loosens a security group or a role, the next run fails
 * and this panel turns red ("drift detected").
 */

import { useEffect, useState } from "react";
import { IconShieldCheck, IconShieldX, IconClockHour4 } from "@tabler/icons-react";
import { api } from "@/lib/api";
import { useLiveEvents, useNow } from "@/lib/live";

type Compliance = {
  interval_s: number;
  runs_24h: number;
  passed_24h: number;
  scheduled_24h: number;
  current: "pass" | "fail" | null;
  last_run: { run_id: string; time: string; passed: number; failed: number; source: string } | null;
  streak_runs: number;
  streak_since: string | null;
  last_pass: string | null;
  last_failure: { time: string; checks: string[] } | null;
  series: { time: string; passed: number; failed: number; source: string }[];
  next_run_in_s: number | null;
};

const since = (iso: string | null, now: number) => {
  if (!iso || !now) return "–";
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} days`;
};

export function ComplianceTimeline() {
  const [data, setData] = useState<Compliance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const now = useNow(1000);
  const { events } = useLiveEvents();
  const lastCompliance = events.find((e) => e.kind === "compliance" || e.kind === "alert")?.id ?? 0;

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const d = await api<Compliance>("/compliance", { timeoutMs: 8000 });
        if (!alive) return;
        setData(d);
        setError(null);
        setLoadedAt(Date.now());
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "unreachable");
      }
    };
    load();
    const id = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [lastCompliance]); // reload at once when a new run arrives on the live stream

  const ok = data?.current === "pass";
  const fail = data?.current === "fail";
  const nextIn = data?.next_run_in_s != null ? Math.max(0, data.next_run_in_s - Math.round((now - loadedAt) / 1000)) : null;

  return (
    <div className="dark overflow-hidden rounded-2xl border border-white/10 bg-[#050b15] text-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-white/70">Continuous compliance · drift detection</p>
        <p className="flex items-center gap-1.5 font-mono text-[11px] text-white/50">
          <IconClockHour4 size={13} />
          {data ? `every ${Math.round(data.interval_s / 60)} min` : ""}
          {nextIn !== null && ` · next run in ${Math.floor(nextIn / 60)}:${String(nextIn % 60).padStart(2, "0")}`}
        </p>
      </div>

      {!data ? (
        <p className="p-6 text-sm text-white/60">{error ? `Private app not reachable: ${error}` : "Loading…"}</p>
      ) : (
        <div className="grid gap-6 p-5 md:grid-cols-[280px_1fr]">
          <div
            className={`rounded-xl border p-5 ${
              fail ? "border-red-500/50 bg-red-500/10 shadow-[0_0_60px_rgb(239_68_68/0.25)]" : ok ? "border-emerald-400/30 bg-emerald-500/5" : "border-white/10 bg-white/5"
            }`}
          >
            {fail ? <IconShieldX size={34} className="text-red-400" /> : <IconShieldCheck size={34} className={ok ? "text-emerald-400" : "text-white/40"} />}
            <p className={`mt-3 text-2xl font-semibold ${fail ? "text-red-300" : ok ? "text-emerald-300" : "text-white/70"}`}>
              {fail ? (data.last_pass ? "Drift detected" : "Checks failing") : ok ? "Secure" : "No runs yet"}
            </p>
            <p className="mt-1 text-sm text-white/60">
              {fail && data.last_failure
                ? `${data.last_pass ? "Was secure until recently. " : "Expected when the app runs off AWS. "}Failing: ${data.last_failure.checks.slice(0, 3).join(", ")}${data.last_failure.checks.length > 3 ? "…" : ""}`
                : ok
                  ? `${data.streak_runs} clean runs in a row, for ${since(data.streak_since, now)}`
                  : "The first scheduled run starts about 20 seconds after the app starts."}
            </p>
            {data.last_run && (
              <p className="mt-3 font-mono text-[11px] text-white/45">
                Last: {data.last_run.passed}/{data.last_run.passed + data.last_run.failed} · {data.last_run.source} · {since(data.last_run.time, now)} ago
              </p>
            )}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap gap-x-8 gap-y-2">
              <Kpi k="Runs in 24 h" v={String(data.runs_24h)} />
              <Kpi k="All 9 passed" v={`${data.passed_24h}/${data.runs_24h}`} />
              <Kpi k="Automatic" v={String(data.scheduled_24h)} />
              <Kpi k="Last failure" v={data.last_failure ? `${since(data.last_failure.time, now)} ago` : "never"} />
            </div>
            <p className="mb-2 mt-5 font-mono text-[10px] uppercase tracking-wider text-white/40">Each square is one run (oldest left) · hover for details</p>
            <div className="flex flex-wrap gap-1">
              {data.series.map((r, i) => (
                <span
                  key={`${r.time}-${i}`}
                  title={`${new Date(r.time).toLocaleString()} · ${r.passed}/${r.passed + r.failed} passed · ${r.source}`}
                  className={`h-5 w-3 rounded-sm ${r.failed ? "bg-red-500" : "bg-emerald-500/80"} ${r.source === "manual" ? "ring-1 ring-amber-300/80" : ""}`}
                />
              ))}
              {data.series.length === 0 && <span className="text-xs text-white/40">No runs in the last 24 hours.</span>}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-white/45">
              Amber outline = someone pressed Run inspection. If a check ever fails, an ALERT event is pushed to every open page at once (watch the live ticker).
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <p className="font-mono text-xl font-semibold tabular-nums">{v}</p>
      <p className="text-[10px] uppercase tracking-wider text-white/45">{k}</p>
    </div>
  );
}
