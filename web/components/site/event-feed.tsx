"use client";

/** The live event stream (Server-Sent Events from the private app), shown as a log. */

import { useState } from "react";
import { KIND_STYLE, ago, useLiveEvents, useNow, type LiveEvent, type StreamStatus } from "@/lib/live";

export const STATUS_TEXT: Record<StreamStatus, { text: string; cls: string; dot: string }> = {
  connecting: { text: "Connecting", cls: "text-white/60", dot: "bg-white/50" },
  live: { text: "Live stream", cls: "text-emerald-300", dot: "bg-emerald-400 animate-pulse" },
  polling: { text: "Live (polling)", cls: "text-emerald-300", dot: "bg-emerald-400" },
  gatehouse: { text: "Gatehouse only", cls: "text-amber-200", dot: "bg-amber-300" },
  offline: { text: "Offline", cls: "text-red-300", dot: "bg-red-400" },
};

const FILTERS: { id: string; label: string; kinds: LiveEvent["kind"][] }[] = [
  { id: "all", label: "All", kinds: [] },
  { id: "ships", label: "Port calls", kinds: ["arrival", "departure"] },
  { id: "ind", label: "Indicators", kinds: ["anomaly", "resume"] },
  { id: "threat", label: "Threats", kinds: ["threat"] },
  { id: "sec", label: "Compliance", kinds: ["compliance", "alert"] },
  { id: "sea", label: "Sea", kinds: ["sea"] },
];

export function EventFeed({ limit = 60 }: { limit?: number }) {
  const { events, status } = useLiveEvents();
  const [filter, setFilter] = useState("all");
  const now = useNow(1000);
  const f = FILTERS.find((x) => x.id === filter)!;
  const list = (f.kinds.length ? events.filter((e) => f.kinds.includes(e.kind)) : events).slice(0, limit);
  const st = STATUS_TEXT[status];

  return (
    <div className="dark overflow-hidden rounded-2xl border border-white/10 bg-[#050b15] text-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-white/70">Operations log · pushed live</p>
        <span className={`inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider ${st.cls}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} /> {st.text}
        </span>
      </div>
      <div className="flex gap-2 overflow-x-auto border-b border-white/10 px-4 py-2.5 font-mono text-[11px]">
        {FILTERS.map((x) => (
          <button
            key={x.id}
            onClick={() => setFilter(x.id)}
            className={`shrink-0 rounded-full border px-3 py-1 transition ${filter === x.id ? "border-amber-300/70 bg-amber-300/15 text-amber-100" : "border-white/15 text-white/65 hover:bg-white/5"}`}
          >
            {x.label}
          </button>
        ))}
      </div>
      <ul className="max-h-[560px] divide-y divide-white/5 overflow-y-auto">
        {list.map((e) => {
          const k = KIND_STYLE[e.kind] ?? KIND_STYLE.system;
          return (
            <li key={e.uid ?? `${e.origin}-${e.id}`} className={`flex gap-3 px-5 py-3 ${e.kind === "alert" ? "bg-red-500/10" : ""}`}>
              <span className="mt-0.5 w-[84px] shrink-0 font-mono text-[10px] uppercase tracking-wider" style={{ color: k.color }}>
                {k.label}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-white/90">
                  {e.title}
                  {e.demo && <span className="ml-2 rounded bg-amber-400/15 px-1.5 py-0.5 font-mono text-[9px] uppercase text-amber-200">demo</span>}
                  {e.region && <span className="ml-2 font-mono text-[10px] uppercase text-white/35">{e.region}</span>}
                </span>
                {e.detail && <span className="block text-xs leading-snug text-white/50">{e.detail}</span>}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-white/40">{ago(e.ts, now)}</span>
            </li>
          );
        })}
        {list.length === 0 && <li className="px-5 py-10 text-center text-sm text-white/45">{status === "offline" ? "No connection to the event stream." : "Waiting for events…"}</li>}
      </ul>
    </div>
  );
}
