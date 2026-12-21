"use client";

/**
 * LiveVessels: real ships around Sydney, from AIS, on a control-room chart.
 *
 * Data comes from /api/ais, served by the AIS relay on the PUBLIC web server
 * (the private app server never connects out). Positions are dead-reckoned
 * between updates from speed and course, so ships glide smoothly. Drag to pan,
 * scroll or use the buttons to zoom, click a ship for its details.
 *
 * The coastline is a simplified outline drawn for this chart. It is not for
 * navigation.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconMinus, IconPlus, IconFocusCentered, IconShip, IconX } from "@tabler/icons-react";

type Ship = {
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
};
type Feed = {
  source: string;
  demo: boolean;
  connected: boolean;
  error: string | null;
  updated: number | null;
  messages: number;
  bbox: [number, number, number, number];
  ships: Ship[];
};

const DEFAULT_BBOX: [number, number, number, number] = [-34.2, 150.98, -33.68, 151.5];
const KX = Math.cos((33.94 * Math.PI) / 180); // longitude shrink at Sydney's latitude
const S = 1000; // SVG units per degree of latitude

/* Simplified Sydney coastline (lat, lon), north to south, closed via the west edge. */
const COAST: [number, number][] = [
  [-33.68, 151.318], [-33.7, 151.307], [-33.725, 151.302], [-33.742, 151.312], [-33.755, 151.297], [-33.775, 151.293],
  [-33.797, 151.288], [-33.808, 151.298], [-33.821, 151.297],
  // Sydney Harbour (in along the north shore, back along the south shore)
  [-33.826, 151.278], [-33.833, 151.262], [-33.842, 151.245], [-33.846, 151.222], [-33.847, 151.205], [-33.843, 151.18],
  [-33.838, 151.14], [-33.835, 151.1], [-33.845, 151.1], [-33.852, 151.14], [-33.857, 151.175], [-33.857, 151.206],
  [-33.86, 151.228], [-33.868, 151.248], [-33.858, 151.265], [-33.85, 151.276], [-33.836, 151.283],
  // eastern beaches
  [-33.84, 151.287], [-33.86, 151.284], [-33.878, 151.28], [-33.891, 151.277], [-33.905, 151.27], [-33.921, 151.259],
  [-33.95, 151.257], [-33.972, 151.25], [-33.99, 151.247], [-34.003, 151.248],
  // Botany Bay (north shore west, south shore east)
  [-33.993, 151.236], [-33.975, 151.226], [-33.968, 151.205], [-33.962, 151.185], [-33.965, 151.165], [-33.968, 151.152],
  [-33.985, 151.14], [-34.0, 151.115], [-34.018, 151.122], [-34.028, 151.148], [-34.022, 151.183], [-34.009, 151.208],
  [-34.006, 151.226],
  // Kurnell peninsula, Cronulla, Royal National Park
  [-34.028, 151.236], [-34.045, 151.218], [-34.055, 151.178], [-34.058, 151.158], [-34.078, 151.152], [-34.086, 151.13],
  [-34.12, 151.1], [-34.16, 151.075], [-34.2, 151.05],
  // close through the land to the west
  [-34.2, 150.9], [-33.68, 150.9],
];

const PLACES: { name: string; lat: number; lon: number; kind: "land" | "water" | "port" }[] = [
  { name: "Manly", lat: -33.797, lon: 151.27, kind: "land" },
  { name: "Sydney CBD", lat: -33.87, lon: 151.207, kind: "land" },
  { name: "Bondi", lat: -33.891, lon: 151.262, kind: "land" },
  { name: "Sydney Airport", lat: -33.946, lon: 151.177, kind: "land" },
  { name: "Port Botany", lat: -33.972, lon: 151.215, kind: "port" },
  { name: "Cronulla", lat: -34.055, lon: 151.14, kind: "land" },
  { name: "Botany Bay", lat: -34.0, lon: 151.17, kind: "water" },
  { name: "Sydney Harbour", lat: -33.851, lon: 151.16, kind: "water" },
  { name: "TASMAN SEA", lat: -33.95, lon: 151.42, kind: "water" },
];

const NAV_STATUS: Record<number, string> = {
  0: "Under way using engine", 1: "At anchor", 2: "Not under command", 3: "Restricted manoeuvrability",
  4: "Constrained by draught", 5: "Moored", 6: "Aground", 7: "Engaged in fishing", 8: "Under way sailing",
};

function kind(t?: number) {
  if (!t) return { label: "Unknown type", color: "#9ca3af" };
  if (t >= 70 && t <= 79) return { label: "Cargo", color: "#22c55e" };
  if (t >= 80 && t <= 89) return { label: "Tanker", color: "#ef4444" };
  if (t >= 60 && t <= 69) return { label: "Passenger", color: "#60a5fa" };
  if (t >= 40 && t <= 49) return { label: "High-speed craft", color: "#22d3ee" };
  if (t === 31 || t === 32 || t === 52) return { label: "Tug / towing", color: "#fbbf24" };
  if (t === 50) return { label: "Pilot", color: "#fb923c" };
  if (t === 51) return { label: "Search & rescue", color: "#f97316" };
  if (t === 30) return { label: "Fishing", color: "#f472b6" };
  if (t === 36 || t === 37) return { label: "Sailing / pleasure", color: "#c084fc" };
  if (t === 35 || t === 55) return { label: "Military / law enforcement", color: "#94a3b8" };
  return { label: "Other", color: "#9ca3af" };
}

/** Dead reckoning: advance a position by speed (knots) and course for dt seconds (capped). */
function project(s: Ship, dt: number): [number, number] {
  const sog = s.sog ?? 0;
  const cog = s.cog ?? s.heading ?? null;
  if (sog < 0.5 || cog === null) return [s.lat, s.lon];
  const t = Math.min(dt, 90);
  const nm = (sog * t) / 3600;
  const rad = (cog * Math.PI) / 180;
  const dLat = (nm * Math.cos(rad)) / 60;
  const dLon = (nm * Math.sin(rad)) / (60 * KX);
  return [s.lat + dLat, s.lon + dLon];
}

export function LiveVessels() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [offline, setOffline] = useState(false);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [now, setNow] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [view, setView] = useState({ zoom: 1, cx: 0, cy: 0 });
  const trails = useRef<Map<number, [number, number][]>>(new Map());
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const bbox = feed?.bbox ?? DEFAULT_BBOX;
  const [latMin, lonMin, latMax, lonMax] = bbox;
  const W = (lonMax - lonMin) * KX * S;
  const H = (latMax - latMin) * S;
  const toXY = useCallback((lat: number, lon: number): [number, number] => [(lon - lonMin) * KX * S, (latMax - lat) * S], [lonMin, latMax]);

  // poll the relay
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/ais", { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const d: Feed = await r.json();
        if (!alive) return;
        for (const s of d.ships) {
          const tr = trails.current.get(s.mmsi) ?? [];
          const last = tr[tr.length - 1];
          if (!last || last[0] !== s.lat || last[1] !== s.lon) tr.push([s.lat, s.lon]);
          trails.current.set(s.mmsi, tr.slice(-24));
        }
        setFeed(d);
        setOffline(false);
        setFetchedAt(Date.now());
      } catch {
        if (alive) setOffline(true);
      }
    };
    load();
    const id = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  // smooth movement between updates
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  const ships = useMemo(() => {
    const list = feed?.ships ?? [];
    const dtBase = fetchedAt ? (now - fetchedAt) / 1000 : 0;
    return list.map((s) => {
      const [lat, lon] = project(s, s.age + dtBase);
      return { ...s, plat: lat, plon: lon };
    });
  }, [feed, fetchedAt, now]);

  const moving = ships.filter((s) => (s.sog ?? 0) >= 0.5).length;
  const sel = ships.find((s) => s.mmsi === selected) ?? null;
  const updatedAgo = feed?.updated ? Math.max(0, Math.round(now / 1000 - feed.updated)) : null;

  // view box from zoom + centre
  const vw = W / view.zoom;
  const vh = H / view.zoom;
  const vx = Math.min(Math.max(W / 2 + view.cx - vw / 2, 0), W - vw);
  const vy = Math.min(Math.max(H / 2 + view.cy - vh / 2, 0), H - vh);
  const zoomBy = (f: number) => setView((v) => ({ ...v, zoom: Math.min(8, Math.max(1, v.zoom * f)) }));
  const focus = (s: { plat: number; plon: number }) => {
    const [x, y] = toXY(s.plat, s.plon);
    setView((v) => ({ zoom: Math.max(v.zoom, 3), cx: x - W / 2, cy: y - H / 2 }));
  };

  const coastPath = useMemo(() => COAST.map(([la, lo], i) => `${i ? "L" : "M"}${toXY(la, lo).join(" ")}`).join(" ") + " Z", [toXY]);
  const [rx, ry] = toXY(-33.975, 151.226); // radar centred on Port Botany
  const unit = H / 720 / view.zoom; // keeps markers a constant size on screen

  const badge = offline
    ? { text: "Feed offline", cls: "border-red-400/40 bg-red-500/10 text-red-300", dot: "bg-red-400" }
    : !feed
      ? { text: "Connecting…", cls: "border-white/15 bg-white/5 text-white/60", dot: "bg-white/50" }
      : feed.demo
        ? { text: "Simulated · demo traffic", cls: "border-amber-300/40 bg-amber-400/10 text-amber-200", dot: "bg-amber-300" }
        : feed.connected
          ? { text: "Live · AIS", cls: "border-emerald-400/40 bg-emerald-500/10 text-emerald-300", dot: "bg-emerald-400 animate-pulse" }
          : { text: "Reconnecting to AIS", cls: "border-amber-300/40 bg-amber-400/10 text-amber-200", dot: "bg-amber-300 animate-pulse" };

  return (
    <div className="dark overflow-hidden rounded-2xl border border-white/10 bg-[#050b15] text-white shadow-2xl shadow-black/30">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3">
        <div className="flex items-center gap-3">
          <IconShip size={18} className="text-amber-300" />
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-white/70">Vessel traffic · Sydney approaches</p>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 uppercase tracking-wider ${badge.cls}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} /> {badge.text}
          </span>
          {updatedAgo !== null && !offline && <span className="text-white/50">updated {updatedAgo}s ago</span>}
        </div>
      </div>

      <div className="grid lg:grid-cols-[1fr_320px]">
        {/* chart */}
        <div className="relative">
          <svg
            ref={svgRef}
            viewBox={`${vx} ${vy} ${vw} ${vh}`}
            className="block aspect-[0.83] w-full cursor-grab touch-none select-none active:cursor-grabbing lg:aspect-auto lg:h-[620px]"
            preserveAspectRatio="xMidYMid slice"
            onWheel={(e) => zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15)}
            onPointerDown={(e) => {
              drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy };
              (e.target as Element).setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!drag.current || !svgRef.current) return;
              const r = svgRef.current.getBoundingClientRect();
              const k = vw / r.width;
              setView((v) => ({ ...v, cx: drag.current!.cx - (e.clientX - drag.current!.x) * k, cy: drag.current!.cy - (e.clientY - drag.current!.y) * k }));
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerLeave={() => (drag.current = null)}
            role="img"
            aria-label={`Chart of ${ships.length} vessels near Sydney`}
          >
            <defs>
              <radialGradient id="sea" cx="70%" cy="40%" r="80%">
                <stop offset="0" stopColor="#0b2236" />
                <stop offset="1" stopColor="#040b16" />
              </radialGradient>
              <pattern id="landHatch" width={8} height={8} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width={8} height={8} fill="#111821" />
                <line x1={0} y1={0} x2={0} y2={8} stroke="#18212c" strokeWidth={3} />
              </pattern>
              <radialGradient id="sweep" cx="0" cy="0" r="1">
                <stop offset="0" stopColor="#22d3ee" stopOpacity="0.25" />
                <stop offset="1" stopColor="#22d3ee" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect x={0} y={0} width={W} height={H} fill="url(#sea)" />

            {/* graticule every 0.05 degrees */}
            {Array.from({ length: Math.round((latMax - latMin) / 0.05) + 1 }).map((_, i) => {
              const la = Math.ceil(latMin / 0.05) * 0.05 + i * 0.05;
              const y = (latMax - la) * S;
              return (
                <g key={`la${i}`}>
                  <line x1={0} x2={W} y1={y} y2={y} stroke="#ffffff" strokeOpacity={0.05} strokeWidth={unit * 0.8} />
                  <text x={vx + 6 * unit} y={y - 3 * unit} fontSize={9 * unit} fill="#ffffff" fillOpacity={0.3} fontFamily="monospace">
                    {Math.abs(la).toFixed(2)}°S
                  </text>
                </g>
              );
            })}
            {Array.from({ length: Math.round((lonMax - lonMin) / 0.05) + 1 }).map((_, i) => {
              const lo = Math.ceil(lonMin / 0.05) * 0.05 + i * 0.05;
              const x = (lo - lonMin) * KX * S;
              return (
                <g key={`lo${i}`}>
                  <line y1={0} y2={H} x1={x} x2={x} stroke="#ffffff" strokeOpacity={0.05} strokeWidth={unit * 0.8} />
                  <text x={x + 3 * unit} y={vy + vh - 6 * unit} fontSize={9 * unit} fill="#ffffff" fillOpacity={0.3} fontFamily="monospace">
                    {lo.toFixed(2)}°E
                  </text>
                </g>
              );
            })}

            {/* land */}
            <path d={coastPath} fill="url(#landHatch)" stroke="#3b4a5c" strokeWidth={unit * 1.4} strokeLinejoin="round" />

            {/* radar rings and sweep around Port Botany */}
            {[60, 140, 230].map((r) => (
              <circle key={r} cx={rx} cy={ry} r={r} fill="none" stroke="#22d3ee" strokeOpacity={0.12} strokeWidth={unit} strokeDasharray={`${4 * unit} ${4 * unit}`} />
            ))}
            <g className="animate-radar" style={{ transformOrigin: `${rx}px ${ry}px`, transformBox: "view-box" }}>
              <path d={`M${rx} ${ry} L${rx + 230} ${ry} A230 230 0 0 0 ${rx + 230 * Math.cos(-0.5)} ${ry + 230 * Math.sin(-0.5)} Z`} fill="#22d3ee" fillOpacity={0.07} />
            </g>

            {/* places */}
            {PLACES.map((p) => {
              const [x, y] = toXY(p.lat, p.lon);
              return (
                <g key={p.name}>
                  {p.kind === "port" && <rect x={x - 3 * unit} y={y - 3 * unit} width={6 * unit} height={6 * unit} fill="#fbbf24" transform={`rotate(45 ${x} ${y})`} />}
                  <text
                    x={x + (p.kind === "port" ? 7 * unit : 0)}
                    y={y + 3 * unit}
                    textAnchor={p.kind === "port" ? "start" : "middle"}
                    fontSize={(p.kind === "water" ? 10 : 9.5) * unit}
                    fontStyle={p.kind === "water" ? "italic" : "normal"}
                    letterSpacing={p.kind === "water" ? 1.5 * unit : 0}
                    fill={p.kind === "port" ? "#fcd34d" : p.kind === "water" ? "#5eead4" : "#94a3b8"}
                    fillOpacity={p.kind === "water" ? 0.55 : 0.85}
                    fontFamily="ui-sans-serif, system-ui"
                  >
                    {p.name}
                  </text>
                </g>
              );
            })}

            {/* trails */}
            {ships.map((s) => {
              const tr = trails.current.get(s.mmsi) ?? [];
              if (tr.length < 2) return null;
              const pts = [...tr, [s.plat, s.plon] as [number, number]].map(([la, lo]) => toXY(la, lo).join(",")).join(" ");
              return <polyline key={`t${s.mmsi}`} points={pts} fill="none" stroke={kind(s.type).color} strokeOpacity={0.35} strokeWidth={unit * 1.2} />;
            })}

            {/* ships */}
            {ships.map((s) => {
              const [x, y] = toXY(s.plat, s.plon);
              const k = kind(s.type);
              const isSel = s.mmsi === selected;
              const isHover = s.mmsi === hover;
              const dir = s.heading ?? s.cog;
              const movingShip = (s.sog ?? 0) >= 0.5 && dir !== null && dir !== undefined;
              const size = (s.length && s.length > 150 ? 1.25 : 1) * unit * (isSel || isHover ? 1.4 : 1);
              return (
                <g
                  key={s.mmsi}
                  transform={`translate(${x} ${y})`}
                  className="cursor-pointer"
                  onPointerEnter={() => setHover(s.mmsi)}
                  onPointerLeave={() => setHover(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelected(s.mmsi);
                  }}
                >
                  {isSel && <circle r={14 * unit} fill="none" stroke="#fbbf24" strokeWidth={unit * 1.5} className="animate-pulse" />}
                  {movingShip ? (
                    <g transform={`rotate(${dir})`}>
                      <line x1={0} y1={0} x2={0} y2={-Math.min(40, 4 + (s.sog ?? 0) * 1.8) * unit} stroke={k.color} strokeOpacity={0.6} strokeWidth={unit} />
                      <path d={`M0 ${-9 * size} L${5 * size} ${6 * size} L0 ${3 * size} L${-5 * size} ${6 * size} Z`} fill={k.color} stroke="#020617" strokeWidth={unit * 0.8} />
                    </g>
                  ) : (
                    <circle r={4 * size} fill={k.color} fillOpacity={0.85} stroke="#020617" strokeWidth={unit * 0.8} />
                  )}
                  {(isSel || isHover || view.zoom >= 2.5) && (
                    <text x={10 * unit} y={-8 * unit} fontSize={10 * unit} fill="#ffffff" fontFamily="ui-sans-serif, system-ui" paintOrder="stroke" stroke="#020617" strokeWidth={3 * unit}>
                      {s.name || `MMSI ${s.mmsi}`}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* chart controls */}
          <div className="absolute right-3 top-3 flex flex-col overflow-hidden rounded-lg border border-white/15 bg-black/60 backdrop-blur">
            <button onClick={() => zoomBy(1.5)} className="p-2 hover:bg-white/10" aria-label="Zoom in">
              <IconPlus size={16} />
            </button>
            <button onClick={() => zoomBy(1 / 1.5)} className="border-t border-white/10 p-2 hover:bg-white/10" aria-label="Zoom out">
              <IconMinus size={16} />
            </button>
            <button onClick={() => setView({ zoom: 1, cx: 0, cy: 0 })} className="border-t border-white/10 p-2 hover:bg-white/10" aria-label="Reset view">
              <IconFocusCentered size={16} />
            </button>
          </div>
          {(offline || (feed && !feed.demo && !feed.connected && feed.error)) && (
            <div className="absolute inset-x-4 bottom-4 rounded-lg border border-white/15 bg-black/70 p-3 text-xs text-white/80 backdrop-blur">
              {offline
                ? "The AIS relay isn't reachable. On AWS it runs on the web server (p08-ais service); locally, start ais-relay/ais_relay.py."
                : `Waiting for the AIS stream: ${feed?.error}`}
            </div>
          )}
          <p className="pointer-events-none absolute bottom-2 left-3 font-mono text-[10px] text-white/35">Simplified coastline · not for navigation</p>
        </div>

        {/* side panel */}
        <div className="flex max-h-[620px] flex-col border-t border-white/10 lg:border-l lg:border-t-0">
          <div className="grid grid-cols-3 divide-x divide-white/10 border-b border-white/10 text-center">
            {[
              ["In view", ships.length],
              ["Moving", moving],
              ["Stationary", ships.length - moving],
            ].map(([l, v]) => (
              <div key={l} className="px-2 py-3">
                <p className="font-mono text-xl font-semibold tabular-nums">{v}</p>
                <p className="text-[10px] uppercase tracking-wider text-white/50">{l}</p>
              </div>
            ))}
          </div>

          {sel ? (
            <div className="border-b border-white/10 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] uppercase tracking-wider" style={{ color: kind(sel.type).color }}>
                    {kind(sel.type).label}
                  </p>
                  <p className="text-lg font-semibold leading-tight">{sel.name || "Name not yet received"}</p>
                </div>
                <button onClick={() => setSelected(null)} className="rounded p-1 hover:bg-white/10" aria-label="Close details">
                  <IconX size={16} />
                </button>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-[11px]">
                <Detail k="MMSI" v={String(sel.mmsi)} />
                <Detail k="Call sign" v={sel.callsign ?? "–"} />
                <Detail k="Speed" v={sel.sog != null ? `${sel.sog.toFixed(1)} kn` : "–"} />
                <Detail k="Course" v={sel.cog != null ? `${Math.round(sel.cog)}°` : "–"} />
                <Detail k="Length" v={sel.length ? `${sel.length} m` : "–"} />
                <Detail k="Destination" v={sel.dest ?? "–"} />
                <Detail k="Status" v={sel.status != null ? (NAV_STATUS[sel.status] ?? "Not defined") : "–"} wide />
                <Detail k="Position" v={`${Math.abs(sel.lat).toFixed(4)}°S ${sel.lon.toFixed(4)}°E`} wide />
                <Detail k="Last report" v={`${sel.age + Math.round((now - fetchedAt) / 1000)} s ago`} wide />
              </dl>
            </div>
          ) : (
            <p className="border-b border-white/10 px-4 py-3 text-xs text-white/50">Click a ship on the chart or in the list for details.</p>
          )}

          <ul className="flex-1 overflow-y-auto text-sm">
            {[...ships]
              .sort((a, b) => (b.sog ?? 0) - (a.sog ?? 0))
              .map((s) => (
                <li key={s.mmsi}>
                  <button
                    onClick={() => {
                      setSelected(s.mmsi);
                      focus(s);
                    }}
                    onPointerEnter={() => setHover(s.mmsi)}
                    onPointerLeave={() => setHover(null)}
                    className={`flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-white/5 ${s.mmsi === selected ? "bg-white/10" : ""}`}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: kind(s.type).color }} />
                    <span className="min-w-0 flex-1 truncate">{s.name || `MMSI ${s.mmsi}`}</span>
                    <span className="font-mono text-[11px] tabular-nums text-white/60">{s.sog != null ? `${s.sog.toFixed(1)} kn` : "–"}</span>
                  </button>
                </li>
              ))}
            {feed && ships.length === 0 && <li className="px-4 py-6 text-center text-xs text-white/50">No vessels reported in the area yet.</li>}
          </ul>

          <div className="border-t border-white/10 px-4 py-3 text-[11px] leading-relaxed text-white/50">
            <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1">
              {[["Cargo", "#22c55e"], ["Tanker", "#ef4444"], ["Passenger", "#60a5fa"], ["Tug", "#fbbf24"], ["Other", "#9ca3af"]].map(([l, c]) => (
                <span key={l} className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full" style={{ background: c }} />
                  {l}
                </span>
              ))}
            </div>
            Source: {feed?.demo ? "simulated demo traffic (no API key set)" : "aisstream.io (AIS, best-effort)"}. Fetched by the public
            gatehouse; the private clearance engine never connects out.
          </div>
        </div>
      </div>
    </div>
  );
}

function Detail({ k, v, wide = false }: { k: string; v: string; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <dt className="text-white/40">{k}</dt>
      <dd className="truncate text-white/90">{v}</dd>
    </div>
  );
}
