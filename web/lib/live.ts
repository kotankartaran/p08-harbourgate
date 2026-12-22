"use client";

/**
 * Real-time data for the whole site.
 *
 *  - Live events (arrivals, departures, anomaly indicators, threats, sea advisories,
 *    compliance runs) come from the PRIVATE app through Nginx as Server-Sent Events
 *    (/api/events/stream). One connection is shared by every component on the page.
 *    If streaming is blocked it falls back to polling /api/events, and if the private
 *    app is down, to the gatehouse's own copy (/api/gate/events).
 *  - Ships, ports, sea conditions and the threat feed come from the gatehouse relay on
 *    the PUBLIC web server (/api/gate/*). Nothing here is typed in by hand.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

export type LiveEvent = {
  id: number;
  uid?: string;
  ts: number;
  kind: "arrival" | "departure" | "anomaly" | "resume" | "threat" | "sea" | "coverage" | "system" | "compliance" | "alert";
  severity: "info" | "low" | "medium" | "high";
  region: "sydney" | "india" | "norway" | "baltic" | null;
  port: string | null;
  mmsi: number | null;
  title: string;
  detail: string;
  data: Record<string, unknown>;
  demo: boolean;
  origin?: string;
};

export type StreamStatus = "connecting" | "live" | "polling" | "gatehouse" | "offline";

type Store = { events: LiveEvent[]; status: StreamStatus; lastId: number };

const MAX = 150;
let store: Store = { events: [], status: "connecting", lastId: 0 };
const listeners = new Set<() => void>();
let started = false;
let es: EventSource | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let gateSeq = 0;
let sseFailures = 0;

function emit(next: Partial<Store>) {
  store = { ...store, ...next };
  listeners.forEach((l) => l());
}

function addEvents(list: LiveEvent[]) {
  if (!list.length) return;
  const seen = new Set(store.events.map((e) => e.uid ?? String(e.id)));
  const fresh = list.filter((e) => !seen.has(e.uid ?? String(e.id)));
  if (!fresh.length) return;
  const events = [...fresh.reverse(), ...store.events].sort((a, b) => b.ts - a.ts).slice(0, MAX);
  const lastId = Math.max(store.lastId, ...fresh.filter((e) => e.origin !== "gatehouse-local").map((e) => e.id || 0));
  emit({ events, lastId });
}

function openStream() {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return startPolling();
  try {
    es = new EventSource(`/api/events/stream${store.lastId ? `?after=${store.lastId}` : ""}`);
  } catch {
    return startPolling();
  }
  es.onopen = () => {
    sseFailures = 0;
    emit({ status: "live" });
  };
  es.onmessage = (m) => {
    try {
      addEvents([JSON.parse(m.data) as LiveEvent]);
    } catch {
      /* ignore malformed */
    }
  };
  es.onerror = () => {
    sseFailures += 1;
    if (sseFailures >= 3) {
      es?.close();
      es = null;
      startPolling();
    } else {
      emit({ status: "connecting" });
    }
  };
}

async function pollOnce() {
  try {
    const r = await fetch(`/api/events?after=${store.lastId}&limit=100`, { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const d = (await r.json()) as { events: LiveEvent[] };
    addEvents(d.events);
    emit({ status: "polling" });
    return true;
  } catch {
    /* private app unreachable: try the gatehouse copy */
  }
  try {
    const r = await fetch(`/api/gate/events?after=${gateSeq}`, { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const d = (await r.json()) as { events: (Omit<LiveEvent, "id"> & { seq: number })[] };
    for (const e of d.events) gateSeq = Math.max(gateSeq, e.seq);
    addEvents(d.events.map((e) => ({ ...e, id: e.seq, origin: "gatehouse-local" }) as LiveEvent));
    emit({ status: "gatehouse" });
  } catch {
    emit({ status: "offline" });
  }
  return false;
}

function startPolling() {
  if (pollTimer) return;
  let polls = 0;
  const tick = async () => {
    await pollOnce();
    polls += 1;
    if (polls % 12 === 0) {
      // about once a minute, try streaming again
      pollTimer = null;
      sseFailures = 0;
      openStream();
      return;
    }
    pollTimer = setTimeout(tick, 5000);
  };
  tick();
}

function ensureStarted() {
  if (started || typeof window === "undefined") return;
  started = true;
  openStream();
}

function subscribe(l: () => void) {
  ensureStarted();
  listeners.add(l);
  return () => listeners.delete(l);
}

const serverSnapshot: Store = { events: [], status: "connecting", lastId: 0 };

/** All live events (newest first) and the connection status, shared across the page. */
export function useLiveEvents(): Store {
  return useSyncExternalStore(subscribe, () => store, () => serverSnapshot);
}

/** Poll a gatehouse endpoint (/api/gate/...). Falls back to `fallback` (e.g. /api/ais) on 404. */
export function useGate<T>(path: string, intervalMs = 5000, fallback?: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const useFallback = useRef(false);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const url = useFallback.current && fallback ? fallback : `/api/gate${path}`;
        const r = await fetch(url, { cache: "no-store" });
        if (r.status === 404 && fallback && !useFallback.current) {
          useFallback.current = true;
          return load();
        }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = (await r.json()) as T;
        if (!alive) return;
        setData(d);
        setError(null);
        setFetchedAt(Date.now());
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "unreachable");
      }
    };
    const loop = async () => {
      await load();
      if (alive) timer = setTimeout(loop, intervalMs);
    };
    loop();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, intervalMs, fallback]);
  return { data, error, fetchedAt };
}

/** Re-render every `ms` (for "x seconds ago" labels). */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [ms]);
  return now;
}

export function ago(tsSeconds: number | null | undefined, nowMs: number) {
  if (!tsSeconds || !nowMs) return "–";
  const s = Math.max(0, Math.round(nowMs / 1000 - tsSeconds));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const KIND_STYLE: Record<LiveEvent["kind"], { label: string; color: string }> = {
  arrival: { label: "Arrival", color: "#22c55e" },
  departure: { label: "Departure", color: "#60a5fa" },
  anomaly: { label: "Indicator", color: "#f59e0b" },
  resume: { label: "AIS resumed", color: "#a3a3a3" },
  threat: { label: "Threat", color: "#ef4444" },
  sea: { label: "Sea", color: "#22d3ee" },
  coverage: { label: "Coverage", color: "#a3a3a3" },
  system: { label: "System", color: "#a3a3a3" },
  compliance: { label: "Compliance", color: "#10b981" },
  alert: { label: "ALERT", color: "#f43f5e" },
};

// ------------------------------------------------------------------ gatehouse types

export type Ship = {
  mmsi: number;
  name?: string;
  lat: number;
  lon: number;
  sog?: number | null;
  cog?: number | null;
  heading?: number | null;
  status?: number;
  type?: number;
  dest?: string;
  length?: number;
  callsign?: string;
  class?: string;
  age: number;
  inport?: string;
  area?: string;
  alerts?: string[];
  eta?: { port: string; port_name: string; minutes: number; km: number };
  tail?: [number, number][];
};

export type SeaConditions = {
  wave_m: number | null;
  wave_dir: number | null;
  wave_period_s: number | null;
  swell_m: number | null;
  sea_temp_c: number | null;
  wind_kn: number | null;
  wind_dir: number | null;
  gust_kn: number | null;
  visibility_m: number | null;
  air_temp_c: number | null;
  weather_code: number | null;
  observed: string | null;
  fetched: number;
};

export type PortInfo = {
  id: string;
  name: string;
  region: "sydney" | "india" | "norway" | "baltic";
  country: string;
  lat: number;
  lon: number;
  r_km: number;
  box: [number, number, number, number];
  coverage: { level: "live" | "sparse" | "none"; ships_15m: number; ships_60m: number; msgs_10m: number; last: number | null };
  in_port: number;
  sea: SeaConditions | null;
  advisory: { level: "green" | "amber" | "red"; text: string; reasons: string[] } | null;
  sea_error: string | null;
};

export type RegionFeed = {
  region: "sydney" | "india" | "norway" | "baltic";
  label: string;
  bbox: [number, number, number, number];
  source: string;
  source_label?: string;
  live_source?: string;
  live_error?: string | null;
  demo: boolean;
  connected: boolean;
  error: string | null;
  updated: number | null;
  messages: number;
  ships: Ship[];
  ports?: PortInfo[];
  alerts?: (Omit<LiveEvent, "id"> & { seq: number })[];
  calls?: (Omit<LiveEvent, "id"> & { seq: number })[];
  thresholds?: { gap_min: number; loiter_min: number; jump_kn: number };
};

export type ShipDetail = Ship & {
  track: [number, number, number][];
  first_seen: number;
  names: string[];
  events: (Omit<LiveEvent, "id"> & { seq: number })[];
};

export const ALERT_LABEL: Record<string, string> = {
  gap: "AIS gap",
  loiter: "Loitering",
  jump: "Position jump",
  ident: "Identity change",
  invalid_mmsi: "Unusual MMSI",
};
