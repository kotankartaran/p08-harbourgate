"use client";

import { useEffect, useState } from "react";
import { api, type StatusResponse } from "@/lib/api";

/** Asks the private app tier (via Nginx) whether it is alive. */
export function LiveStatus({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<"loading" | "up" | "down">("loading");
  const [data, setData] = useState<StatusResponse | null>(null);

  useEffect(() => {
    let alive = true;
    api<StatusResponse>("/status", { timeoutMs: 5000 })
      .then((d) => {
        if (!alive) return;
        setData(d);
        setState("up");
      })
      .catch(() => alive && setState("down"));
    return () => {
      alive = false;
    };
  }, []);

  const dot = state === "up" ? "bg-emerald-500" : state === "down" ? "bg-rose-500" : "bg-amber-500";
  const label =
    state === "up" ? "Private app tier online" : state === "down" ? "App tier unreachable" : "Contacting app tier…";

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-sm">
        <span className="relative flex h-2.5 w-2.5">
          {state === "up" && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          )}
          <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${dot}`} />
        </span>
        <span className="font-medium">{label}</span>
      </div>
      {!compact && data && (
        <p className="font-mono text-xs text-neutral-600 dark:text-neutral-400">
          {data.private_ip} · {data.instance_id} · {data.az}
        </p>
      )}
      {!compact && state === "down" && (
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Expected on a laptop without the app tier running. On AWS this means Nginx cannot reach port 5000.
        </p>
      )}
    </div>
  );
}
