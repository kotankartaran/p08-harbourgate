"use client";

import { useEffect, useState } from "react";
import { IconWorld, IconLoader2 } from "@tabler/icons-react";
import { Card, StatusPill } from "@/components/site/section";

/**
 * The visitor's own browser tries ports on the public web server that must be closed.
 * A security group DROPS packets silently, so the attempt times out.
 *
 * Port 22 is not tried: browsers refuse to connect to it themselves ("unsafe port"),
 * which would prove nothing. Port 22 is covered by tests/run-tests.sh from a laptop.
 */
const PORTS = [
  { port: 5000, why: "The app tier's port. Open only between the two servers." },
  { port: 3306, why: "A database port. Nothing should answer." },
  { port: 8080, why: "A common admin/proxy port. Nothing should answer." },
];

type Outcome = { port: number; status: "PASS" | "FAIL"; detail: string; ms: number };

async function probe(port: number, timeoutMs = 4000): Promise<Outcome> {
  const url = `${window.location.protocol}//${window.location.hostname}:${port}/`;
  const controller = new AbortController();
  const start = performance.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(url, { mode: "no-cors", signal: controller.signal, cache: "no-store" });
    return { port, status: "FAIL", detail: "Something answered on this port", ms: Math.round(performance.now() - start) };
  } catch (e) {
    const ms = Math.round(performance.now() - start);
    const timedOut = e instanceof DOMException && e.name === "AbortError";
    return {
      port,
      status: "PASS",
      detail: timedOut
        ? `No answer after ${timeoutMs / 1000} s: packets dropped (security group)`
        : "Connection refused or blocked before reaching a service",
      ms,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function BrowserTest() {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Outcome[] | null>(null);
  const [host, setHost] = useState("this server");
  useEffect(() => setHost(window.location.hostname), []);

  const run = async () => {
    setRunning(true);
    setResults(null);
    const out = await Promise.all(PORTS.map((p) => probe(p.port)));
    setResults(out);
    setRunning(false);
  };

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-xl">
          <h3 className="flex items-center gap-2 font-semibold">
            <IconWorld size={18} className="text-sky-600 dark:text-sky-400" /> Test from your browser
          </h3>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Your own browser, outside AWS, tries to open ports on the public web server ({host}) that must stay closed.
            The app server cannot even be tried: it has no public address.
          </p>
        </div>
        <button
          onClick={run}
          disabled={running}
          className="inline-flex items-center gap-2 rounded-full border border-neutral-300 px-4 py-2 text-sm font-semibold hover:bg-neutral-100 disabled:opacity-60 dark:border-white/20 dark:hover:bg-white/10"
        >
          {running && <IconLoader2 size={16} className="animate-spin" />}
          {running ? "Trying ports…" : "Try to break in"}
        </button>
      </div>

      <ul className="mt-4 divide-y divide-neutral-200 text-sm dark:divide-white/10">
        {PORTS.map((p) => {
          const r = results?.find((x) => x.port === p.port);
          return (
            <li key={p.port} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className="w-20 font-mono">:{p.port}</span>
              <span className="min-w-0 flex-1 text-neutral-600 dark:text-neutral-400">{r ? r.detail : p.why}</span>
              {running ? (
                <IconLoader2 size={16} className="animate-spin text-neutral-400" />
              ) : r ? (
                <StatusPill status={r.status} />
              ) : (
                <StatusPill status="PENDING" />
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-neutral-500">
        Port 22 is not tried here because browsers refuse that port on their own. The laptop test script checks it.
      </p>
    </Card>
  );
}
