"use client";

import { useEffect, useMemo, useState } from "react";
import { IconCircleCheck, IconCircleX, IconDownload } from "@tabler/icons-react";
import WorldMap from "@/components/ui/world-map";
import { Card, StatusPill } from "@/components/site/section";
import { COST, REGION, RULES, THREATS } from "@/lib/project";

/* ------------------------------------------------------------------ */
/* Traffic rules                                                        */
/* ------------------------------------------------------------------ */

export function RulesTable() {
  return (
    <div className="overflow-x-auto rounded-2xl border border-neutral-200 dark:border-white/10">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="bg-neutral-50 text-neutral-600 dark:bg-white/5 dark:text-neutral-400">
          <tr>
            <th className="px-4 py-3 font-medium">From</th>
            <th className="px-4 py-3 font-medium">To</th>
            <th className="px-4 py-3 font-medium">Port</th>
            <th className="px-4 py-3 font-medium">Result</th>
            <th className="px-4 py-3 font-medium">Because</th>
          </tr>
        </thead>
        <tbody>
          {RULES.map((r) => (
            <tr key={r.from + r.to + r.port} className="border-t border-neutral-200 dark:border-white/10">
              <td className="px-4 py-3">{r.from}</td>
              <td className="px-4 py-3">{r.to}</td>
              <td className="px-4 py-3 font-mono text-neutral-600 dark:text-neutral-400">{r.port}</td>
              <td className="px-4 py-3">
                {r.allowed ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                    <IconCircleCheck size={16} /> Allowed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
                    <IconCircleX size={16} /> Blocked
                  </span>
                )}
              </td>
              <td className="px-4 py-3 text-xs text-neutral-600 dark:text-neutral-400">{r.why}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Threat model                                                         */
/* ------------------------------------------------------------------ */

export function ThreatModel() {
  return (
    <div className="overflow-x-auto rounded-2xl border border-neutral-200 dark:border-white/10">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="bg-neutral-50 text-neutral-600 dark:bg-white/5 dark:text-neutral-400">
          <tr>
            <th className="px-4 py-3 font-medium">STRIDE</th>
            <th className="px-4 py-3 font-medium">Threat</th>
            <th className="px-4 py-3 font-medium">Control</th>
            <th className="px-4 py-3 font-medium">Proof</th>
          </tr>
        </thead>
        <tbody>
          {THREATS.map((t) => (
            <tr key={t.threat} className="border-t border-neutral-200 align-top dark:border-white/10">
              <td className="px-4 py-3 font-semibold">{t.stride}</td>
              <td className="px-4 py-3">{t.threat}</td>
              <td className="px-4 py-3 text-neutral-700 dark:text-neutral-300">{t.control}</td>
              <td className="px-4 py-3 text-accent">{t.proof}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Cost calculator                                                      */
/* ------------------------------------------------------------------ */

const usd = (n: number) => `$${n.toFixed(2)}`;

export function CostCalculator() {
  const [hours, setHours] = useState(730);
  const [gb, setGb] = useState(5);

  const c = useMemo(() => {
    const natHours = COST.natHourly * hours;
    const natData = COST.natPerGb * gb;
    const natIp = COST.publicIpv4Hourly * hours; // a public NAT Gateway also uses a public IPv4 address
    const webIp = COST.publicIpv4Hourly * hours;
    const typical = natHours + natData + natIp + webIp;
    const ours = webIp;
    return { natHours, natData, natIp, webIp, typical, ours, saved: typical - ours };
  }, [hours, gb]);

  return (
    <Card>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-5">
          <label className="text-sm">
            <span className="flex justify-between">
              <span>Hours running per month</span>
              <span className="font-mono">{hours} h</span>
            </span>
            <input type="range" min={10} max={730} step={10} value={hours} onChange={(e) => setHours(Number(e.target.value))} className="mt-2 w-full accent-accent" />
          </label>
          <label className="text-sm">
            <span className="flex justify-between">
              <span>Data the app server sends out (GB)</span>
              <span className="font-mono">{gb} GB</span>
            </span>
            <input type="range" min={0} max={100} step={1} value={gb} onChange={(e) => setGb(Number(e.target.value))} className="mt-2 w-full accent-accent" />
          </label>
          <p className="text-xs text-neutral-500">
            AWS published rates (US example region; {REGION.name} differs slightly): NAT Gateway ${COST.natHourly}/hour + $
            {COST.natPerGb}/GB processed; public IPv4 ${COST.publicIpv4Hourly}/hour. Source:{" "}
            <a href={COST.sourceUrl} className="underline" target="_blank" rel="noreferrer">
              Amazon VPC pricing
            </a>
            . EC2 and EBS are the same in both designs and left out.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl border border-neutral-200 p-4 dark:border-white/10">
            <p className="text-neutral-500">Typical design (with NAT)</p>
            <p className="mt-1 font-mono text-2xl font-bold">{usd(c.typical)}</p>
            <ul className="mt-3 space-y-1 text-xs text-neutral-600 dark:text-neutral-400">
              <li>NAT hours {usd(c.natHours)}</li>
              <li>NAT data {usd(c.natData)}</li>
              <li>NAT public IP {usd(c.natIp)}</li>
              <li>Web public IP {usd(c.webIp)}</li>
            </ul>
          </div>
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 dark:border-amber-400/30 dark:bg-amber-500/10">
            <p className="text-neutral-600 dark:text-neutral-400">Our zero-NAT design</p>
            <p className="mt-1 font-mono text-2xl font-bold text-accent">{usd(c.ours)}</p>
            <ul className="mt-3 space-y-1 text-xs text-neutral-600 dark:text-neutral-400">
              <li>Web public IP {usd(c.webIp)}</li>
              <li>S3 gateway endpoint $0.00</li>
              <li>Instance Connect Endpoint $0.00</li>
            </ul>
          </div>
          <div className="col-span-2 rounded-xl bg-neutral-900 p-4 text-white dark:bg-white dark:text-black">
            <p className="text-sm opacity-80">Saved per month</p>
            <p className="font-mono text-2xl font-bold">{usd(c.saved)}</p>
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Outside-in results (from tests/run-tests.sh)                         */
/* ------------------------------------------------------------------ */

type OutsideIn = {
  generated_at: string;
  target: string;
  sample?: boolean;
  results: { name: string; expected: string; observed: string; status: "PASS" | "FAIL" }[];
};

export function OutsideInResults() {
  const [data, setData] = useState<OutsideIn | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    fetch("/evidence/outside-in.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setMissing(true));
  }, []);

  if (missing)
    return (
      <Card>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          No results yet. Run <code className="font-mono">tests/run-tests.sh &lt;web-ip&gt;</code> from a laptop and copy the JSON
          it writes into <code className="font-mono">web/public/evidence/</code>.
        </p>
      </Card>
    );
  if (!data) return null;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {data.sample ? (
          <>
            <StatusPill status="SAMPLE" /> Example file: replace it with your real run.
          </>
        ) : (
          <>
            Run against <span className="font-mono">{data.target}</span> on {new Date(data.generated_at).toLocaleString()}.
          </>
        )}
      </p>
      <div className="overflow-x-auto rounded-2xl border border-neutral-200 dark:border-white/10">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-neutral-50 text-neutral-600 dark:bg-white/5 dark:text-neutral-400">
            <tr>
              <th className="px-4 py-3 font-medium">Test (from a laptop on the internet)</th>
              <th className="px-4 py-3 font-medium">Expected</th>
              <th className="px-4 py-3 font-medium">Observed</th>
              <th className="px-4 py-3 font-medium">Result</th>
            </tr>
          </thead>
          <tbody>
            {data.results.map((r) => (
              <tr key={r.name} className="border-t border-neutral-200 dark:border-white/10">
                <td className="px-4 py-3">{r.name}</td>
                <td className="px-4 py-3 text-neutral-600 dark:text-neutral-400">{r.expected}</td>
                <td className="px-4 py-3 font-mono text-xs">{r.observed}</td>
                <td className="px-4 py-3">
                  <StatusPill status={data.sample ? "SAMPLE" : r.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Security headers of this very site                                   */
/* ------------------------------------------------------------------ */

const EXPECTED_HEADERS = [
  "content-security-policy",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
];

export function HeadersPanel() {
  const [headers, setHeaders] = useState<Record<string, string> | null>(null);
  const [server, setServer] = useState<string | null>(null);

  useEffect(() => {
    fetch("/", { method: "HEAD", cache: "no-store" })
      .then((r) => {
        const h: Record<string, string> = {};
        r.headers.forEach((v, k) => (h[k] = v));
        setHeaders(h);
        setServer(r.headers.get("server"));
      })
      .catch(() => setHeaders({}));
  }, []);

  if (!headers) return null;
  const present = EXPECTED_HEADERS.filter((h) => headers[h]);

  return (
    <Card>
      <p className="mb-3 text-sm">
        This page asked its own web server for its response headers.{" "}
        <span className="font-semibold">
          {present.length} / {EXPECTED_HEADERS.length}
        </span>{" "}
        security headers present.
        {present.length === 0 && " (Expected when running locally; Nginx adds them on AWS.)"}
      </p>
      <ul className="divide-y divide-neutral-200 text-sm dark:divide-white/10">
        {EXPECTED_HEADERS.map((h) => (
          <li key={h} className="flex items-start gap-3 py-2">
            <StatusPill status={headers[h] ? "PASS" : "FAIL"} />
            <div className="min-w-0">
              <p className="font-mono">{h}</p>
              {headers[h] && <p className="break-words font-mono text-xs text-neutral-500">{headers[h]}</p>}
            </div>
          </li>
        ))}
        <li className="flex items-start gap-3 py-2">
          <StatusPill status={server && /\d/.test(server) ? "FAIL" : "PASS"} />
          <div>
            <p className="font-mono">server</p>
            <p className="font-mono text-xs text-neutral-500">{server ?? "(not sent)"} · version must be hidden</p>
          </div>
        </li>
      </ul>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Reachability map and downloads                                       */
/* ------------------------------------------------------------------ */

const MAP_DOTS = [
  { start: { lat: 17.385, lng: 78.4867 }, end: { lat: REGION.lat, lng: REGION.lng } },
  { start: { lat: 28.6139, lng: 77.209 }, end: { lat: REGION.lat, lng: REGION.lng } },
  { start: { lat: 1.3521, lng: 103.8198 }, end: { lat: REGION.lat, lng: REGION.lng } },
  { start: { lat: 51.5074, lng: -0.1278 }, end: { lat: REGION.lat, lng: REGION.lng } },
  { start: { lat: 40.7128, lng: -74.006 }, end: { lat: REGION.lat, lng: REGION.lng } },
  { start: { lat: 35.6762, lng: 139.6503 }, end: { lat: REGION.lat, lng: REGION.lng } },
];

export function ReachabilityMap() {
  return (
    <div>
      <p className="mb-4 text-center text-sm text-neutral-600 dark:text-neutral-400">
        Anyone, anywhere, reaches {REGION.name} on port 80. Every other port, and the whole private subnet, stays closed.
      </p>
      <WorldMap dots={MAP_DOTS} />
    </div>
  );
}

const DOWNLOADS = [
  { file: "/evidence/project-plan.pdf", label: "Project plan (PDF)" },
  { file: "/evidence/frontend-plan.pdf", label: "Website design plan (PDF)" },
  { file: "/evidence/outside-in.json", label: "Laptop test results (JSON)" },
];

export function Downloads() {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {DOWNLOADS.map((d) => (
        <a
          key={d.file}
          href={d.file}
          download
          className="flex items-center gap-3 rounded-xl border border-neutral-200 p-4 text-sm hover:bg-neutral-50 dark:border-white/10 dark:hover:bg-white/5"
        >
          <IconDownload size={18} className="text-accent" />
          {d.label}
        </a>
      ))}
    </div>
  );
}
