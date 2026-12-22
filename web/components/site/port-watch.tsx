"use client";

/**
 * Live sea conditions and berthing advisories for each port (Open-Meteo, fetched
 * by the gatehouse every 15 minutes), plus live AIS coverage per port.
 * The advisory thresholds are demo values, not any port authority's rules.
 */

import { IconWind, IconRipple, IconEye, IconTemperature, IconShip, IconAntenna } from "@tabler/icons-react";
import { ago, useGate, useNow, type PortInfo } from "@/lib/live";
import { INDIA_PORTS } from "@/lib/regions";

const ADV = {
  green: { label: "Normal", cls: "border-emerald-400/40 bg-emerald-500/10 text-emerald-300", bar: "bg-emerald-400" },
  amber: { label: "Caution", cls: "border-amber-300/40 bg-amber-400/10 text-amber-200", bar: "bg-amber-300" },
  red: { label: "Restricted", cls: "border-red-400/40 bg-red-500/10 text-red-300", bar: "bg-red-500" },
} as const;

const COVER = {
  live: { label: "Live AIS", cls: "text-emerald-300", dot: "bg-emerald-400" },
  sparse: { label: "Sparse AIS", cls: "text-amber-200", dot: "bg-amber-300" },
  none: { label: "No AIS receiver", cls: "text-white/50", dot: "bg-white/30" },
} as const;

const compass = (d: number | null | undefined) => (d == null ? "" : ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(d / 45) % 8]);
const fmt = (v: number | null | undefined, digits = 1, unit = "") => (v == null ? "–" : `${v.toFixed(digits)}${unit}`);

export function PortWatch({ region = "india" }: { region?: "india" | "sydney" }) {
  const { data, error } = useGate<{ ports: PortInfo[]; demo: boolean; sea_on: boolean }>("/ports", 30000);
  const now = useNow(5000);
  const ports = (data?.ports ?? []).filter((p) => p.region === region);
  const order = region === "india" ? INDIA_PORTS.map((p) => p.id) : ["botany", "jackson"];
  ports.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

  if (!data) {
    return (
      <div className="dark rounded-2xl border border-white/10 bg-[#050b15] p-8 text-center text-sm text-white/60">
        {error ? "The gatehouse relay isn't reachable yet (ais-relay/ais_relay.py, or the p08-ais service on AWS)." : "Loading live port conditions…"}
      </div>
    );
  }

  return (
    <div className="dark grid gap-4 text-white sm:grid-cols-2 xl:grid-cols-3">
      {ports.map((p) => {
        const adv = p.advisory ? ADV[p.advisory.level] : null;
        const cov = COVER[p.coverage.level];
        const c = p.sea;
        return (
          <article key={p.id} className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#050b15] p-5 shadow-xl shadow-black/20">
            {adv && <div className={`absolute inset-x-0 top-0 h-1 ${adv.bar}`} />}
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/45">
                  {INDIA_PORTS.find((x) => x.id === p.id)?.coast ?? "AU"} coast · {p.lat.toFixed(2)}°{p.lat < 0 ? "S" : "N"} {p.lon.toFixed(2)}°E
                </p>
                <h3 className="mt-1 text-lg font-semibold tracking-tight">{p.name}</h3>
              </div>
              {adv ? (
                <span className={`shrink-0 rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider ${adv.cls}`}>{adv.label}</span>
              ) : (
                <span className="shrink-0 rounded-full border border-white/15 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-white/50">No data</span>
              )}
            </div>

            <p className="mt-2 min-h-[2.5em] text-sm text-white/70">
              {p.advisory ? (
                <>
                  {p.advisory.text}
                  {p.advisory.reasons.length > 0 && <span className="text-white/45"> · {p.advisory.reasons.join(", ")}</span>}
                </>
              ) : (
                (p.sea_error ?? "Waiting for the first sea-conditions update")
              )}
            </p>

            <dl className="mt-4 grid grid-cols-2 gap-3 font-mono text-[11px]">
              <Stat icon={<IconRipple size={14} />} k="Waves" v={fmt(c?.wave_m, 1, " m")} sub={c?.wave_period_s ? `${c.wave_period_s.toFixed(0)} s · ${compass(c.wave_dir)}` : ""} />
              <Stat icon={<IconRipple size={14} className="opacity-60" />} k="Swell" v={fmt(c?.swell_m, 1, " m")} />
              <Stat icon={<IconWind size={14} />} k="Wind" v={c?.wind_kn != null ? `${c.wind_kn.toFixed(0)} kn ${compass(c.wind_dir)}` : "–"} sub={c?.gust_kn != null ? `gusts ${c.gust_kn.toFixed(0)} kn` : ""} />
              <Stat icon={<IconEye size={14} />} k="Visibility" v={c?.visibility_m != null ? `${(c.visibility_m / 1000).toFixed(1)} km` : "–"} />
              <Stat icon={<IconTemperature size={14} />} k="Sea / air" v={`${fmt(c?.sea_temp_c, 0, "°")} / ${fmt(c?.air_temp_c, 0, "°C")}`} />
              <Stat icon={<IconShip size={14} />} k="In port now" v={String(p.in_port)} sub="ships inside geofence" />
            </dl>

            <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 font-mono text-[10px] text-white/45">
              <span className={`inline-flex items-center gap-1.5 ${cov.cls}`} title={`${p.coverage.ships_15m} ships heard in 15 min, ${p.coverage.msgs_10m} reports in 10 min`}>
                <IconAntenna size={12} />
                <span className={`h-1.5 w-1.5 rounded-full ${cov.dot}`} /> {cov.label} · {p.coverage.ships_60m} ships/h
              </span>
              <span>{c?.fetched ? `sea data ${ago(c.fetched, now)}` : ""}</span>
            </div>
          </article>
        );
      })}
      <p className="col-span-full font-mono text-[10px] leading-relaxed text-neutral-500">
        Sea and weather: Open-Meteo (open-meteo.com, CC BY 4.0), model values near each port, refreshed every 15 minutes. Advisory thresholds (gusts 22/34 kn, waves
        1.5/2.5 m, visibility 3/1 km) are demo values for this project, not port authority rules.
      </p>
    </div>
  );
}

function Stat({ icon, k, v, sub }: { icon: React.ReactNode; k: string; v: string; sub?: string }) {
  return (
    <div className="rounded-lg bg-white/[0.04] px-3 py-2">
      <dt className="flex items-center gap-1.5 text-white/45">
        {icon}
        {k}
      </dt>
      <dd className="mt-0.5 text-sm text-white/90">{v}</dd>
      {sub ? <dd className="text-[10px] text-white/40">{sub}</dd> : null}
    </div>
  );
}

export function VesselFinderEmbed() {
  return (
    <div className="dark overflow-hidden rounded-2xl border border-white/10 bg-[#050b15] text-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-white/70">Full Indian coastline · VesselFinder live map</p>
        <a href="https://www.vesselfinder.com/" target="_blank" rel="noopener noreferrer" className="font-mono text-[11px] text-amber-300 hover:underline">
          Open on vesselfinder.com ↗
        </a>
      </div>
      <iframe
        src="/embed/india-map.html"
        title="VesselFinder live AIS map of India"
        className="block h-[520px] w-full border-0"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
      />
      <p className="border-t border-white/10 px-5 py-3 text-[11px] leading-relaxed text-white/50">
        This map is VesselFinder&apos;s, shown in an isolated frame with its own narrow security policy. It uses their larger receiver network, so it shows more ships
        than our free feed. Our own rules (geofences, ETA, indicators) run only on the ships in our feed above.
      </p>
    </div>
  );
}
