"use client";

/** A thin site-wide strip under the header with the latest live events. */

import Link from "next/link";
import { KIND_STYLE, useLiveEvents, useNow } from "@/lib/live";
import { STATUS_TEXT } from "@/components/site/event-feed";

export function LiveTicker() {
  const { events, status } = useLiveEvents();
  const st = STATUS_TEXT[status];
  const latest = events.slice(0, 10);
  const now = useNow(15000);
  const alert = now > 0 && events.find((e) => e.kind === "alert" && now / 1000 - e.ts < 900);

  return (
    <div className={`dark border-b text-white ${alert ? "border-red-500/40 bg-red-950" : "border-white/10 bg-[#050b15]"}`}>
      <div className="mx-auto flex h-8 max-w-7xl items-center gap-4 overflow-hidden px-6 font-mono text-[11px] md:px-10">
        <Link href="/live" className={`flex shrink-0 items-center gap-2 uppercase tracking-wider ${st.cls}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
          {status === "live" || status === "polling" ? "Live" : st.text}
        </Link>
        <div className="relative min-w-0 flex-1 overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_3%,black_92%,transparent)]">
          {latest.length ? (
            <div className="animate-marquee flex w-max gap-10 whitespace-nowrap" style={{ animationDuration: `${Math.max(30, latest.length * 9)}s` }}>
              {[...latest, ...latest].map((e, i) => (
                <span key={`${e.uid ?? e.id}-${i}`} className="inline-flex items-center gap-2 text-white/75">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: KIND_STYLE[e.kind]?.color }} />
                  <span style={{ color: KIND_STYLE[e.kind]?.color }}>{KIND_STYLE[e.kind]?.label}</span>
                  {e.title}
                </span>
              ))}
            </div>
          ) : (
            <span className="text-white/40">Waiting for live events from the harbour…</span>
          )}
        </div>
        <Link href="/live" className="hidden shrink-0 text-amber-300 hover:underline sm:inline">
          Watch floor →
        </Link>
      </div>
    </div>
  );
}
