"use client";

/**
 * LiveVessels: real ships around Sydney and six Indian ports, from AIS.
 *
 * Data comes from the gatehouse relay on the PUBLIC web server (/api/gate/ais),
 * which also detects port arrivals/departures (geofences), estimates arrival
 * times and raises anomaly indicators. The private app server never connects
 * out. If the new relay is not installed yet, the Sydney view falls back to
 * yesterday's /api/ais route.
 */

import { useEffect, useMemo, useState } from "react";
import { IconShip, IconX, IconAlertTriangle, IconAnchor, IconList } from "@tabler/icons-react";
import { VesselChart, NAV_STATUS, shipKind, project, type PlottedShip } from "@/components/site/vessel-chart";
import { REGION_PORTS, REGION_TABS, SYDNEY_PORTS, overviewChart, portChart, type RegionId } from "@/lib/regions";
import { ALERT_LABEL, KIND_STYLE, ago, useGate, useNow, type RegionFeed, type ShipDetail } from "@/lib/live";

type Tab = "ships" | "calls" | "alerts";

const COVER = {
  live: { text: "Live", cls: "bg-emerald-400" },
  sparse: { text: "Sparse", cls: "bg-amber-300" },
  none: { text: "No receiver", cls: "bg-white/30" },
} as const;

export function LiveVessels({ initialRegion = "sydney", showTabs = true }: { initialRegion?: RegionId; showTabs?: boolean }) {
  const [region, setRegion] = useState<RegionId>(initialRegion);
  const [chartId, setChartId] = useState<string>(initialRegion);
  const [selected, setSelected] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("ships");
  const [focus, setFocus] = useState<{ lat: number; lon: number; n: number } | null>(null);
  const now = useNow(500);

  const { data: feed, error, fetchedAt } = useGate<RegionFeed>(`/ais?region=${region}`, 5000, region === "sydney" ? "/api/ais" : undefined);
  const offline = !!error && !feed;
  const live = useMemo(() => (feed && feed.region !== undefined ? feed : feed ? { ...feed, region } : null), [feed, region]);

  const regionPorts = REGION_PORTS[region];
  const def = chartId === region ? overviewChart(region) : portChart(chartId);

  const ships: PlottedShip[] = useMemo(() => {
    const list = live?.ships ?? [];
    const dtBase = fetchedAt ? (now - fetchedAt) / 1000 : 0;
    const [a, b, c, d] = def.bbox;
    return list
      .map((s) => {
        const [lat, lon] = project(s, s.age + dtBase, def.kx);
        return { ...s, plat: lat, plon: lon };
      })
      .filter((s) => s.plat >= a - 0.05 && s.plat <= c + 0.05 && s.plon >= b - 0.05 && s.plon <= d + 0.05);
  }, [live, fetchedAt, now, def]);

  const ports = useMemo(() => {
    const fromFeed = live?.ports;
    const base = region === "sydney" ? SYDNEY_PORTS : REGION_PORTS[region];
    return base.map((p) => {
      const f = fromFeed?.find((x) => x.id === p.id);
      return { ...p, advisory: f?.advisory ?? undefined, coverage: f?.coverage, in_port: f?.in_port ?? 0 };
    });
  }, [live, region]);

  const [detail, setDetail] = useState<ShipDetail | null>(null);
  useEffect(() => {
    if (selected === null) return;
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch(`/api/gate/ship?mmsi=${selected}`, { cache: "no-store" });
        if (!r.ok) throw new Error();
        const d = (await r.json()) as ShipDetail;
        if (alive) setDetail(d);
      } catch {
        if (alive) setDetail(null);
      }
    };
    load();
    const id = setInterval(load, 10000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [selected]);

  const moving = ships.filter((s) => (s.sog ?? 0) >= 0.5).length;
  const sel = ships.find((s) => s.mmsi === selected) ?? (live?.ships.find((s) => s.mmsi === selected) as PlottedShip | undefined) ?? null;
  const updatedAgo = live?.updated ? Math.max(0, Math.round(now / 1000 - live.updated)) : null;
  const calls = live?.calls ?? [];
  const alerts = live?.alerts ?? [];

  const switchRegion = (r: RegionId) => {
    setRegion(r);
    setChartId(r);
    setSelected(null);
    setDetail(null);
  };
  const choose = (mmsi: number, area?: string) => {
    setSelected(mmsi);
    const s = live?.ships.find((x) => x.mmsi === mmsi);
    if (region !== "sydney" && area && area !== chartId && regionPorts.some((p) => p.id === area)) setChartId(area);
    if (s) setFocus({ lat: s.lat, lon: s.lon, n: Date.now() });
  };

  const badge = offline
    ? { text: "Feed offline", cls: "border-red-400/40 bg-red-500/10 text-red-300", dot: "bg-red-400" }
    : !live
      ? { text: "Connecting…", cls: "border-white/15 bg-white/5 text-white/60", dot: "bg-white/50" }
      : live.demo
        ? { text: "Simulated · demo traffic", cls: "border-amber-300/40 bg-amber-400/10 text-amber-200", dot: "bg-amber-300" }
        : live.connected
          ? { text: "Live · AIS", cls: "border-emerald-400/40 bg-emerald-500/10 text-emerald-300", dot: "bg-emerald-400 animate-pulse" }
          : { text: "Reconnecting to AIS", cls: "border-amber-300/40 bg-amber-400/10 text-amber-200", dot: "bg-amber-300 animate-pulse" };
  const liveName = live && !live.demo ? (live.source === "kystverket" ? "Kystverket" : live.source === "digitraffic" ? "Digitraffic" : "AIS") : "";
  if (liveName && live?.connected && !offline) badge.text = `Live · ${liveName}`;

  return (
    <div className="dark overflow-hidden rounded-2xl border border-white/10 bg-[#050b15] text-white shadow-2xl shadow-black/30">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <IconShip size={18} className="text-amber-300" />
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-white/70">Vessel traffic · {def.label}</p>
          {showTabs && (
            <div className="ml-1 flex rounded-lg border border-white/15 p-0.5 font-mono text-[11px]" role="tablist" aria-label="Region">
              {REGION_TABS.map((r) => (
                <button
                  key={r.id}
                  role="tab"
                  aria-selected={region === r.id}
                  onClick={() => switchRegion(r.id)}
                  title={`Ships from ${r.live}`}
                  className={`rounded-md px-3 py-1 uppercase tracking-wider transition ${region === r.id ? "bg-amber-300 text-neutral-950" : "text-white/60 hover:text-white"}`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 uppercase tracking-wider ${badge.cls}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} /> {badge.text}
          </span>
          {updatedAgo !== null && !offline && <span className="text-white/50">updated {updatedAgo}s ago</span>}
        </div>
      </div>

      {/* port chips with live coverage */}
      {regionPorts.length > 0 && (
        <div className="flex gap-2 overflow-x-auto border-b border-white/10 px-4 py-2.5 font-mono text-[11px]">
          {[{ id: region as string, short: "All ports" }, ...regionPorts].map((p) => {
            const cov = ports.find((x) => x.id === p.id)?.coverage?.level;
            const active = chartId === p.id;
            return (
              <button
                key={p.id}
                onClick={() => {
                  setChartId(p.id);
                  setSelected(null);
                }}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 transition ${active ? "border-amber-300/70 bg-amber-300/15 text-amber-100" : "border-white/15 text-white/70 hover:bg-white/5"}`}
              >
                {p.id !== region && <span className={`h-1.5 w-1.5 rounded-full ${COVER[cov ?? "none"].cls}`} title={`AIS coverage: ${COVER[cov ?? "none"].text}`} />}
                {"short" in p ? p.short : ""}
              </button>
            );
          })}
        </div>
      )}

      <div className="grid lg:grid-cols-[1fr_340px]">
        <VesselChart
          def={def}
          ships={ships}
          ports={chartId === region ? ports : ports.filter((p) => p.id === chartId)}
          selected={selected}
          onSelect={(m) => choose(m!)}
          onPortClick={region !== "sydney" && chartId === region ? (id) => setChartId(id) : undefined}
          track={detail && detail.mmsi === selected ? detail.track.map(([a, b]) => [a, b] as [number, number]) : undefined}
          focus={focus}
          overlay={
            offline || (live && !live.demo && !live.connected && live.error) ? (
              <div className="absolute inset-x-4 bottom-8 rounded-lg border border-white/15 bg-black/70 p-3 text-xs text-white/80 backdrop-blur">
                {offline
                  ? "The gatehouse relay isn't reachable. On AWS it runs on the web server (p08-ais service); locally, start ais-relay/ais_relay.py."
                  : `Waiting for the AIS stream: ${live?.error}`}
              </div>
            ) : region !== "sydney" && live && !live.demo && ships.length === 0 ? (
              <div className="absolute inset-x-4 bottom-8 rounded-lg border border-white/15 bg-black/70 p-3 text-xs text-white/80 backdrop-blur">
                {region === "india"
                  ? "No AIS reports from this area right now. Free AIS comes from volunteer receivers on the coast, and Indian ports have few. The live VesselFinder map on the India page shows the full picture."
                  : "No ship reports in this port area yet. Reports arrive every few seconds to minutes; give it a moment."}
              </div>
            ) : null
          }
        />

        {/* side panel */}
        <div className="flex max-h-[680px] flex-col border-t border-white/10 lg:max-h-[620px] lg:border-l lg:border-t-0">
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
            <div className="max-h-[52%] overflow-y-auto border-b border-white/10 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] uppercase tracking-wider" style={{ color: shipKind(sel.type).color }}>
                    {shipKind(sel.type).label}
                    {sel.inport && <span className="ml-2 rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300">In port</span>}
                  </p>
                  <p className="text-lg font-semibold leading-tight">{sel.name || "Name not yet received"}</p>
                </div>
                <button
                  onClick={() => {
                    setSelected(null);
                    setDetail(null);
                  }}
                  className="rounded p-1 hover:bg-white/10"
                  aria-label="Close details"
                >
                  <IconX size={16} />
                </button>
              </div>
              {(sel.alerts?.length ?? 0) > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {sel.alerts!.map((a) => (
                    <span key={a} className="inline-flex items-center gap-1 rounded-md bg-amber-400/15 px-2 py-0.5 text-[11px] text-amber-200">
                      <IconAlertTriangle size={12} /> {ALERT_LABEL[a] ?? a}
                    </span>
                  ))}
                </div>
              )}
              {sel.eta && (
                <p className="mt-3 rounded-lg bg-cyan-400/10 px-3 py-2 font-mono text-[11px] text-cyan-200">
                  ETA {sel.eta.port_name}: ~{sel.eta.minutes < 90 ? `${sel.eta.minutes} min` : `${(sel.eta.minutes / 60).toFixed(1)} h`} · {sel.eta.km} km to go
                </p>
              )}
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-[11px]">
                <Detail k="MMSI" v={String(sel.mmsi)} />
                <Detail k="Call sign" v={sel.callsign ?? "–"} />
                <Detail k="Speed" v={sel.sog != null ? `${sel.sog.toFixed(1)} kn` : "–"} />
                <Detail k="Course" v={sel.cog != null ? `${Math.round(sel.cog)}°` : "–"} />
                <Detail k="Length" v={sel.length ? `${sel.length} m` : "–"} />
                <Detail k="Destination" v={sel.dest ?? "–"} />
                <Detail k="Status" v={sel.status != null ? (NAV_STATUS[sel.status] ?? "Not defined") : "–"} wide />
                <Detail k="Position" v={`${Math.abs(sel.lat).toFixed(4)}°${sel.lat < 0 ? "S" : "N"} ${sel.lon.toFixed(4)}°E`} wide />
                <Detail k="Last report" v={`${sel.age + Math.round((now - fetchedAt) / 1000)} s ago`} />
                <Detail k="Tracked for" v={detail?.first_seen ? ago(detail.first_seen, now).replace(" ago", "") : "–"} />
              </dl>
              {detail && detail.track.length > 1 && <SpeedSpark track={detail.track} />}
              {detail && detail.events.length > 0 && (
                <ul className="mt-3 space-y-1.5 border-t border-white/10 pt-3 text-[11px]">
                  {detail.events.slice(0, 6).map((e) => (
                    <li key={e.uid ?? e.seq} className="flex gap-2">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: KIND_STYLE[e.kind]?.color }} />
                      <span className="text-white/80">{e.title}</span>
                      <span className="ml-auto shrink-0 text-white/40">{ago(e.ts, now)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="border-b border-white/10 px-4 py-3 text-xs text-white/50">Click a ship on the chart or in the list for details, its track and its ETA.</p>
          )}

          <div className="flex border-b border-white/10 text-[11px]" role="tablist">
            {(
              [
                ["ships", "Ships", ships.length, IconList],
                ["calls", "Port calls", calls.length, IconAnchor],
                ["alerts", "Indicators", alerts.length, IconAlertTriangle],
              ] as const
            ).map(([id, label, n, Icon]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`flex flex-1 items-center justify-center gap-1.5 px-2 py-2 uppercase tracking-wider transition ${tab === id ? "border-b-2 border-amber-300 text-white" : "text-white/50 hover:text-white"}`}
              >
                <Icon size={13} /> {label}
                <span className="rounded bg-white/10 px-1 tabular-nums">{n}</span>
              </button>
            ))}
          </div>

          <ul className="flex-1 overflow-y-auto text-sm">
            {tab === "ships" &&
              [...ships]
                .sort((a, b) => (b.alerts?.length ?? 0) - (a.alerts?.length ?? 0) || (b.sog ?? 0) - (a.sog ?? 0))
                .map((s) => (
                  <li key={s.mmsi}>
                    <button
                      onClick={() => choose(s.mmsi, s.area)}
                      className={`flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-white/5 ${s.mmsi === selected ? "bg-white/10" : ""}`}
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: shipKind(s.type).color }} />
                      <span className="min-w-0 flex-1 truncate">{s.name || `MMSI ${s.mmsi}`}</span>
                      {(s.alerts?.length ?? 0) > 0 && <IconAlertTriangle size={13} className="shrink-0 text-amber-300" />}
                      {s.eta && <span className="shrink-0 font-mono text-[10px] text-cyan-300">ETA {s.eta.minutes < 90 ? `${s.eta.minutes}m` : `${Math.round(s.eta.minutes / 60)}h`}</span>}
                      <span className="font-mono text-[11px] tabular-nums text-white/60">{s.sog != null ? `${s.sog.toFixed(1)} kn` : "–"}</span>
                    </button>
                  </li>
                ))}
            {tab === "ships" && live && ships.length === 0 && <li className="px-4 py-6 text-center text-xs text-white/50">No vessels reported in this area yet.</li>}

            {tab === "calls" &&
              (calls.length ? (
                calls.map((e) => (
                  <li key={e.uid ?? e.seq}>
                    <button onClick={() => e.mmsi && choose(e.mmsi, e.port ?? undefined)} className="flex w-full gap-3 px-4 py-2 text-left hover:bg-white/5">
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: KIND_STYLE[e.kind].color }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{e.title}</span>
                        <span className="block truncate text-[11px] text-white/45">{e.detail || "–"}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-white/40">{ago(e.ts, now)}</span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="px-4 py-6 text-center text-xs leading-relaxed text-white/50">
                  No arrivals or departures yet. A port call is recorded when a ship crosses a port&apos;s dashed geofence.
                </li>
              ))}

            {tab === "alerts" &&
              (alerts.length ? (
                alerts.map((e) => (
                  <li key={e.uid ?? e.seq}>
                    <button onClick={() => e.mmsi && choose(e.mmsi, e.port ?? undefined)} className="flex w-full gap-3 px-4 py-2 text-left hover:bg-white/5">
                      <IconAlertTriangle size={14} className={`mt-0.5 shrink-0 ${e.kind === "resume" ? "text-white/40" : "text-amber-300"}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block">{e.title}</span>
                        <span className="block text-[11px] leading-snug text-white/45">{e.detail}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-white/40">{ago(e.ts, now)}</span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="px-4 py-6 text-center text-xs leading-relaxed text-white/50">
                  No indicators. Rules: AIS gap over {live?.thresholds?.gap_min ?? 15} min, loitering over {live?.thresholds?.loiter_min ?? 90} min, position jumps
                  over {live?.thresholds?.jump_kn ?? 60} kn, identity changes.
                </li>
              ))}
          </ul>

          <div className="border-t border-white/10 px-4 py-3 text-[11px] leading-relaxed text-white/50">
            <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1">
              {[["Cargo", "#22c55e"], ["Tanker", "#ef4444"], ["Passenger", "#60a5fa"], ["Tug", "#fbbf24"], ["Other", "#9ca3af"]].map(([l, c]) => (
                <span key={l} className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full" style={{ background: c }} />
                  {l}
                </span>
              ))}
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full border border-dashed border-amber-400" /> Indicator
              </span>
            </div>
            Source:{" "}
            {live?.demo
              ? region === "norway" || region === "baltic"
                ? `simulated demo traffic, because the live feed (${live.source_label}) can't be reached from this network right now${live.live_error ? `: ${live.live_error}` : ""}. It switches to real ships by itself as soon as the feed answers`
                : "simulated demo traffic (aisstream.io stopped issuing keys and closes on 31 Dec 2026)"
              : (live?.source_label ?? "aisstream.io (AIS, best-effort)")}
            . Fetched by the public gatehouse; the private clearance engine never connects out. Indicators are prompts for a human to look, never proof.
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

/** Speed over the tracked period, worked out from the track points themselves. */
function SpeedSpark({ track }: { track: [number, number, number][] }) {
  const pts: { t: number; kn: number }[] = [];
  for (let i = 1; i < track.length; i++) {
    const [la1, lo1, t1] = track[i - 1];
    const [la2, lo2, t2] = track[i];
    const dt = t2 - t1;
    if (dt <= 0) continue;
    const dy = (la2 - la1) * 60;
    const dx = (lo2 - lo1) * 60 * Math.cos((la1 * Math.PI) / 180);
    const kn = (Math.hypot(dx, dy) / dt) * 3600;
    if (kn < 60) pts.push({ t: t2, kn });
  }
  if (pts.length < 2) return null;
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const max = Math.max(5, ...pts.map((p) => p.kn));
  const w = 280;
  const h = 44;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(((p.t - t0) / Math.max(1, t1 - t0)) * w).toFixed(1)} ${(h - (p.kn / max) * (h - 4)).toFixed(1)}`).join(" ");
  return (
    <div className="mt-3">
      <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-white/40">
        Speed timeline · {Math.round((t1 - t0) / 60)} min · max {max.toFixed(1)} kn
      </p>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-11 w-full" preserveAspectRatio="none" aria-hidden>
        <path d={d} fill="none" stroke="#22d3ee" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
