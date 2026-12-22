"use client";

/**
 * Live threat feed: real requests from the internet that hit our web server and
 * were blocked, rate-limited or were probing for secrets. Nginx streams its access
 * log to the gatehouse relay on the same machine, which classifies each request.
 * Attacker addresses are partly masked.
 */

import { IconShieldLock, IconBug } from "@tabler/icons-react";
import { ago, useGate, useNow } from "@/lib/live";

type Threats = {
  listening: boolean;
  day: string;
  total: number;
  legit: number;
  blocked: number;
  unique_sources: number;
  by_category: { category: string; label: string; count: number }[];
  top_paths: { path: string; count: number }[];
  series: { t: number; blocked: number; legit: number }[];
  recent: { ts: number; ip: string; category: string; label: string; method: string; path: string; status: number; agent: string }[];
  note: string;
};

const CAT_COLOR: Record<string, string> = {
  probe: "#ef4444",
  scanner: "#f97316",
  rate_limited: "#f59e0b",
  method_denied: "#eab308",
  malformed: "#a855f7",
};

export function ThreatFeed() {
  const { data, error } = useGate<Threats>("/threats", 5000);
  const now = useNow(1000);

  if (!data) {
    return (
      <div className="dark rounded-2xl border border-white/10 bg-[#050b15] p-8 text-center text-sm text-white/60">
        {error ? "The gatehouse relay isn't reachable yet." : "Connecting to the threat feed…"}
      </div>
    );
  }

  // always show 36 five-minute slots (3 hours), empty where there was no traffic
  const lastSlot = Math.floor(now / 1000 / 300) * 300 || (data.series.at(-1)?.t ?? 0);
  const byT = new Map(data.series.map((b) => [b.t, b]));
  const slots = Array.from({ length: 36 }, (_, i) => {
    const t = lastSlot - (35 - i) * 300;
    return byT.get(t) ?? { t, blocked: 0, legit: 0 };
  });
  const max = Math.max(1, ...slots.map((b) => b.blocked + b.legit));
  const catMax = Math.max(1, ...data.by_category.map((c) => c.count));
  const blockedPct = data.total ? Math.round((data.blocked / data.total) * 100) : 0;

  return (
    <div className="dark overflow-hidden rounded-2xl border border-white/10 bg-[#050b15] text-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-3">
        <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-white/70">
          <IconShieldLock size={15} className="text-red-400" /> Live threat feed · today (UTC)
        </p>
        <span
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[11px] uppercase tracking-wider ${
            data.listening ? "border-red-400/40 bg-red-500/10 text-red-300" : "border-white/15 text-white/50"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${data.listening ? "animate-pulse bg-red-400" : "bg-white/40"}`} />
          {data.listening ? "Watching port 80" : "Log feed not connected"}
        </span>
      </div>

      <div className="grid grid-cols-2 divide-white/10 border-b border-white/10 md:grid-cols-4 md:divide-x">
        {[
          ["Blocked / suspicious", data.blocked, "text-red-300"],
          ["Normal requests", data.legit, "text-emerald-300"],
          ["Attacking sources", data.unique_sources, "text-amber-200"],
          ["Share of traffic", `${blockedPct}%`, "text-white"],
        ].map(([k, v, cls]) => (
          <div key={k as string} className="px-5 py-4">
            <p className={`font-mono text-2xl font-semibold tabular-nums ${cls}`}>{v}</p>
            <p className="text-[10px] uppercase tracking-wider text-white/45">{k}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 p-5 lg:grid-cols-[1.3fr_1fr]">
        <div>
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-white/40">Requests per 5 minutes, last 3 hours · red = blocked or suspicious</p>
          <div className="flex h-32 items-end gap-[3px]" role="img" aria-label="Requests per 5 minutes">
            {slots.map((b) => (
              <div key={b.t} className="flex h-full flex-1 flex-col justify-end" title={`${new Date(b.t * 1000).toLocaleTimeString()} · ${b.blocked} blocked · ${b.legit} normal`}>
                <div className="w-full rounded-t-sm bg-red-500/85" style={{ height: `${(b.blocked / max) * 100}%` }} />
                <div className="w-full bg-emerald-500/40" style={{ height: `${(b.legit / max) * 100}%` }} />
              </div>
            ))}
          </div>

          <p className="mb-2 mt-6 font-mono text-[10px] uppercase tracking-wider text-white/40">What they tried</p>
          <ul className="space-y-2">
            {data.by_category.map((c) => (
              <li key={c.category} className="text-xs">
                <div className="flex justify-between text-white/75">
                  <span>{c.label}</span>
                  <span className="font-mono tabular-nums">{c.count}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-white/5">
                  <div className="h-full rounded-full" style={{ width: `${(c.count / catMax) * 100}%`, background: CAT_COLOR[c.category] ?? "#ef4444" }} />
                </div>
              </li>
            ))}
            {data.by_category.length === 0 && <li className="text-xs text-white/45">Nothing suspicious yet today. Bots usually find a new public IP within minutes.</li>}
          </ul>

          {data.top_paths.length > 0 && (
            <>
              <p className="mb-2 mt-6 font-mono text-[10px] uppercase tracking-wider text-white/40">Most-probed paths</p>
              <div className="flex flex-wrap gap-1.5">
                {data.top_paths.map((p) => (
                  <span key={p.path} className="rounded-md bg-white/5 px-2 py-1 font-mono text-[11px] text-white/75">
                    {p.path} <span className="text-white/40">×{p.count}</span>
                  </span>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="min-w-0">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-white/40">Latest (addresses masked)</p>
          <ul className="max-h-[380px] space-y-1 overflow-y-auto pr-1">
            {data.recent.map((r, i) => (
              <li key={`${r.ts}-${i}`} className="rounded-lg bg-white/[0.03] px-3 py-2 font-mono text-[11px]">
                <div className="flex items-center gap-2">
                  <IconBug size={12} style={{ color: CAT_COLOR[r.category] }} />
                  <span className="text-white/80">{r.ip}</span>
                  <span className="ml-auto text-white/40">{ago(r.ts, now)}</span>
                </div>
                <div className="mt-0.5 truncate text-white/60" title={r.agent}>
                  {r.method} {r.path} → <span className={r.status >= 400 ? "text-red-300" : "text-white/80"}>{r.status}</span> · {r.label}
                </div>
              </li>
            ))}
            {data.recent.length === 0 && <li className="text-xs text-white/45">Waiting for the first suspicious request…</li>}
          </ul>
        </div>
      </div>
      <p className="border-t border-white/10 px-5 py-3 text-[11px] leading-relaxed text-white/45">{data.note}</p>
    </div>
  );
}
