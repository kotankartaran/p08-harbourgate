"use client";

/**
 * VesselChart: a control-room chart of live AIS ships for one area.
 *
 * Positions are dead-reckoned between updates from speed and course, so ships
 * glide smoothly. Drag to pan, scroll or use the buttons to zoom, click a ship
 * for details. Port areas (geofences) are drawn as dashed circles, coloured by
 * the live berthing advisory. Outlines are simplified and not for navigation.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { IconMinus, IconPlus, IconFocusCentered } from "@tabler/icons-react";
import type { ChartDef } from "@/lib/regions";
import type { PortInfo, Ship } from "@/lib/live";

const S = 1000; // SVG units per degree of latitude

export const NAV_STATUS: Record<number, string> = {
  0: "Under way using engine", 1: "At anchor", 2: "Not under command", 3: "Restricted manoeuvrability",
  4: "Constrained by draught", 5: "Moored", 6: "Aground", 7: "Engaged in fishing", 8: "Under way sailing",
};

export function shipKind(t?: number) {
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

export const ADVISORY_COLOR = { green: "#22c55e", amber: "#f59e0b", red: "#ef4444" } as const;

/** Dead reckoning: advance a position by speed (knots) and course for dt seconds (capped). */
export function project(s: Ship, dt: number, kx: number): [number, number] {
  const sog = s.sog ?? 0;
  const cog = s.cog ?? s.heading ?? null;
  if (sog < 0.5 || cog === null) return [s.lat, s.lon];
  const t = Math.min(dt, 90);
  const nm = (sog * t) / 3600;
  const rad = (cog * Math.PI) / 180;
  return [s.lat + (nm * Math.cos(rad)) / 60, s.lon + (nm * Math.sin(rad)) / (60 * kx)];
}

export type PlottedShip = Ship & { plat: number; plon: number };

export function VesselChart({
  def,
  ships,
  ports = [],
  selected,
  onSelect,
  onPortClick,
  track,
  className = "",
  overlay,
  focus,
}: {
  def: ChartDef;
  ships: PlottedShip[];
  ports?: { id: string; name: string; lat: number; lon: number; r_km: number; advisory?: PortInfo["advisory"]; coverage?: PortInfo["coverage"] }[];
  selected: number | null;
  onSelect: (mmsi: number | null) => void;
  onPortClick?: (id: string) => void;
  track?: [number, number][];
  className?: string;
  overlay?: React.ReactNode;
  focus?: { lat: number; lon: number; n: number } | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [view, setView] = useState({ zoom: 1, cx: 0, cy: 0, key: def.id });
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // reset the view when the chart changes
  const v = view.key === def.id ? view : { zoom: 1, cx: 0, cy: 0, key: def.id };
  const setV = (f: (o: typeof v) => Partial<typeof v>) => setView((o) => ({ ...(o.key === def.id ? o : v), ...f(o.key === def.id ? o : v), key: def.id }));

  const [latMin, lonMin, latMax, lonMax] = def.bbox;
  const kx = def.kx;
  const W = (lonMax - lonMin) * kx * S;
  const H = (latMax - latMin) * S;
  const toXY = useCallback((lat: number, lon: number): [number, number] => [(lon - lonMin) * kx * S, (latMax - lat) * S], [lonMin, latMax, kx]);

  // centre on a ship when the parent asks (derived state, updated during render)
  const [focusN, setFocusN] = useState<number | null>(null);
  if (focus && focus.n !== focusN) {
    setFocusN(focus.n);
    const [x, y] = [(focus.lon - lonMin) * kx * S, (latMax - focus.lat) * S];
    setView((o) => ({ zoom: Math.max(o.key === def.id ? o.zoom : 1, def.port ? 2 : 3), cx: x - W / 2, cy: y - H / 2, key: def.id }));
  }

  const vw = W / v.zoom;
  const vh = H / v.zoom;
  const vx = Math.min(Math.max(W / 2 + v.cx - vw / 2, 0), W - vw);
  const vy = Math.min(Math.max(H / 2 + v.cy - vh / 2, 0), H - vh);
  const maxZoom = 8;
  const zoomBy = (f: number) => setV((o) => ({ zoom: Math.min(maxZoom, Math.max(1, o.zoom * f)) }));

  const landPaths = useMemo(
    () => def.land.map((r) => r.map(([la, lo], i) => `${i ? "L" : "M"}${toXY(la, lo).map((n) => n.toFixed(1)).join(" ")}`).join(" ") + " Z"),
    [def.land, toXY],
  );
  const unit = H / 720 / v.zoom; // keeps markers a constant size on screen
  const hatch = (8 * H) / 520; // same land hatching as yesterday's Sydney chart
  const kmUnit = S / 111.32;
  const fmtLat = (la: number) => `${Math.abs(la).toFixed(def.decimals)}°${la < 0 ? "S" : "N"}`;
  const fmtLon = (lo: number) => `${lo.toFixed(def.decimals)}°E`;
  const radar = def.radar ? toXY(def.radar[0], def.radar[1]) : null;
  const radarR = (def.port ? 0.12 : 0.23) * S;

  const latLines = Math.round((latMax - latMin) / def.grid) + 1;
  const lonLines = Math.round((lonMax - lonMin) / def.grid) + 1;

  return (
    <div className={`relative ${className}`}>
      <svg
        ref={svgRef}
        viewBox={`${vx} ${vy} ${vw} ${vh}`}
        className="block aspect-[0.83] w-full cursor-grab touch-none select-none active:cursor-grabbing lg:aspect-auto lg:h-[620px]"
        preserveAspectRatio="xMidYMid slice"
        onWheel={(e) => zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15)}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, cx: v.cx, cy: v.cy, moved: false };
        }}
        onPointerMove={(e) => {
          if (!drag.current || !svgRef.current) return;
          const dx = e.clientX - drag.current.x;
          const dy = e.clientY - drag.current.y;
          if (!drag.current.moved && Math.hypot(dx, dy) < 4) return;
          if (!drag.current.moved) {
            drag.current.moved = true;
            (e.target as Element).setPointerCapture?.(e.pointerId);
          }
          const r = svgRef.current.getBoundingClientRect();
          const k = vw / r.width;
          const d = drag.current;
          setV(() => ({ cx: d.cx - dx * k, cy: d.cy - dy * k }));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerLeave={() => (drag.current = null)}
        role="img"
        aria-label={`Chart of ${ships.length} vessels: ${def.label}`}
      >
        <defs>
          <radialGradient id={`sea-${def.id}`} cx="70%" cy="40%" r="80%">
            <stop offset="0" stopColor="#0b2236" />
            <stop offset="1" stopColor="#040b16" />
          </radialGradient>
          <pattern id={`land-${def.id}`} width={hatch} height={hatch} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={hatch} height={hatch} fill="#111821" />
            <line x1={0} y1={0} x2={0} y2={hatch} stroke="#18212c" strokeWidth={hatch * 0.375} />
          </pattern>
        </defs>
        <rect x={0} y={0} width={W} height={H} fill={`url(#sea-${def.id})`} />

        {/* graticule */}
        {Array.from({ length: latLines }).map((_, i) => {
          const la = Math.ceil(latMin / def.grid) * def.grid + i * def.grid;
          if (la > latMax) return null;
          const y = (latMax - la) * S;
          return (
            <g key={`la${i}`}>
              <line x1={0} x2={W} y1={y} y2={y} stroke="#ffffff" strokeOpacity={0.05} strokeWidth={unit * 0.8} />
              <text x={vx + 6 * unit} y={y - 3 * unit} fontSize={9 * unit} fill="#ffffff" fillOpacity={0.3} fontFamily="monospace">
                {fmtLat(la)}
              </text>
            </g>
          );
        })}
        {Array.from({ length: lonLines }).map((_, i) => {
          const lo = Math.ceil(lonMin / def.grid) * def.grid + i * def.grid;
          if (lo > lonMax) return null;
          const x = (lo - lonMin) * kx * S;
          return (
            <g key={`lo${i}`}>
              <line y1={0} y2={H} x1={x} x2={x} stroke="#ffffff" strokeOpacity={0.05} strokeWidth={unit * 0.8} />
              <text x={x + 3 * unit} y={vy + vh - 6 * unit} fontSize={9 * unit} fill="#ffffff" fillOpacity={0.3} fontFamily="monospace">
                {fmtLon(lo)}
              </text>
            </g>
          );
        })}

        {/* land */}
        {landPaths.map((d, i) => (
          <path key={i} d={d} fill={`url(#land-${def.id})`} stroke="#3b4a5c" strokeWidth={unit * 1.4} strokeLinejoin="round" />
        ))}

        {/* radar rings and sweep */}
        {radar && (
          <>
            {[0.26, 0.6, 1].map((f) => (
              <circle key={f} cx={radar[0]} cy={radar[1]} r={radarR * f} fill="none" stroke="#22d3ee" strokeOpacity={0.12} strokeWidth={unit} strokeDasharray={`${4 * unit} ${4 * unit}`} />
            ))}
            <g className="animate-radar" style={{ transformOrigin: `${radar[0]}px ${radar[1]}px`, transformBox: "view-box" }}>
              <path
                d={`M${radar[0]} ${radar[1]} L${radar[0] + radarR} ${radar[1]} A${radarR} ${radarR} 0 0 0 ${radar[0] + radarR * Math.cos(-0.5)} ${radar[1] + radarR * Math.sin(-0.5)} Z`}
                fill="#22d3ee"
                fillOpacity={0.07}
              />
            </g>
          </>
        )}

        {/* places */}
        {def.places.map((p) => {
          const [x, y] = toXY(p.lat, p.lon);
          return (
            <text
              key={p.name}
              x={x}
              y={y + 3 * unit}
              textAnchor="middle"
              fontSize={(p.kind === "water" ? 10 : 9.5) * unit}
              fontStyle={p.kind === "water" ? "italic" : "normal"}
              letterSpacing={p.kind === "water" ? 1.5 * unit : 0}
              fill={p.kind === "water" ? "#5eead4" : "#94a3b8"}
              fillOpacity={p.kind === "water" ? 0.55 : 0.85}
              fontFamily="ui-sans-serif, system-ui"
            >
              {p.name}
            </text>
          );
        })}

        {/* port areas (geofences): arrival / departure is detected when a ship crosses this line */}
        {ports.map((p) => {
          const [x, y] = toXY(p.lat, p.lon);
          const color = p.advisory ? ADVISORY_COLOR[p.advisory.level] : "#fbbf24";
          const rr = Math.max(p.r_km * kmUnit, 7 * unit);
          return (
            <g
              key={p.id}
              className={onPortClick ? "cursor-pointer" : ""}
              onClick={(e) => {
                if (!onPortClick) return;
                e.stopPropagation();
                onPortClick(p.id);
              }}
            >
              <circle cx={x} cy={y} r={rr} fill={color} fillOpacity={0.06} stroke={color} strokeOpacity={0.7} strokeWidth={unit * 1.2} strokeDasharray={`${5 * unit} ${3 * unit}`} />
              <rect x={x - 3.5 * unit} y={y - 3.5 * unit} width={7 * unit} height={7 * unit} fill={color} transform={`rotate(45 ${x} ${y})`} />
              <text x={x + 9 * unit} y={y - 6 * unit} fontSize={10 * unit} fill="#fde68a" fontFamily="ui-sans-serif, system-ui" fontWeight={600} paintOrder="stroke" stroke="#020617" strokeWidth={3 * unit}>
                {p.name}
              </text>
            </g>
          );
        })}

        {/* selected ship: full track from the gatehouse */}
        {track && track.length > 1 && (
          <polyline
            points={track.map(([la, lo]) => toXY(la, lo).join(",")).join(" ")}
            fill="none"
            stroke="#fbbf24"
            strokeOpacity={0.8}
            strokeWidth={unit * 1.6}
            strokeDasharray={`${3 * unit} ${2 * unit}`}
          />
        )}

        {/* short trails */}
        {ships.map((s) => {
          const tr = s.tail ?? [];
          if (tr.length < 2) return null;
          const pts = [...tr, [s.plat, s.plon] as [number, number]].map(([la, lo]) => toXY(la, lo).join(",")).join(" ");
          return <polyline key={`t${s.mmsi}`} points={pts} fill="none" stroke={shipKind(s.type).color} strokeOpacity={0.35} strokeWidth={unit * 1.2} />;
        })}

        {/* ships */}
        {ships.map((s) => {
          const [x, y] = toXY(s.plat, s.plon);
          const k = shipKind(s.type);
          const isSel = s.mmsi === selected;
          const isHover = s.mmsi === hover;
          const dir = s.heading ?? s.cog;
          const movingShip = (s.sog ?? 0) >= 0.5 && dir !== null && dir !== undefined;
          const size = (s.length && s.length > 150 ? 1.25 : 1) * unit * (isSel || isHover ? 1.4 : 1);
          const flagged = (s.alerts?.length ?? 0) > 0;
          return (
            <g
              key={s.mmsi}
              transform={`translate(${x} ${y})`}
              className="cursor-pointer"
              onPointerEnter={() => setHover(s.mmsi)}
              onPointerLeave={() => setHover(null)}
              onClick={(e) => {
                e.stopPropagation();
                onSelect(s.mmsi);
              }}
            >
              {flagged && <circle r={11 * unit} fill="none" stroke="#f59e0b" strokeWidth={unit * 1.4} strokeDasharray={`${2 * unit} ${2 * unit}`} />}
              {isSel && <circle r={14 * unit} fill="none" stroke="#fbbf24" strokeWidth={unit * 1.5} className="animate-pulse" />}
              {movingShip ? (
                <g transform={`rotate(${dir})`}>
                  <line x1={0} y1={0} x2={0} y2={-Math.min(40, 4 + (s.sog ?? 0) * 1.8) * unit} stroke={k.color} strokeOpacity={0.6} strokeWidth={unit} />
                  <path d={`M0 ${-9 * size} L${5 * size} ${6 * size} L0 ${3 * size} L${-5 * size} ${6 * size} Z`} fill={k.color} stroke="#020617" strokeWidth={unit * 0.8} />
                </g>
              ) : (
                <circle r={4 * size} fill={k.color} fillOpacity={0.85} stroke="#020617" strokeWidth={unit * 0.8} />
              )}
              {(isSel || isHover || v.zoom >= 2.5 || def.port) && (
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
        <button onClick={() => setV(() => ({ zoom: 1, cx: 0, cy: 0 }))} className="border-t border-white/10 p-2 hover:bg-white/10" aria-label="Reset view">
          <IconFocusCentered size={16} />
        </button>
      </div>
      {overlay}
      <p className="pointer-events-none absolute bottom-2 left-3 font-mono text-[10px] text-white/35">Simplified outline · not for navigation</p>
    </div>
  );
}
