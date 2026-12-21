"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { TRADE_LANES } from "@/lib/project";

// WebGL (three.js): browser only.
const Globe3D = dynamic(() => import("@/components/ui/3d-globe").then((m) => m.Globe3D), { ssr: false });

// Marker images are inline SVGs, so the page's Content-Security-Policy (img-src 'self' data:) allows them.
const pin = (fill: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="${fill}" stroke="white" stroke-width="3"/><path d="M16 8v14M11 12h10M9 18c1 4 4 5 7 5s6-1 7-5" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  )}`;

const MARKERS = [
  { lat: TRADE_LANES[0].end.lat, lng: TRADE_LANES[0].end.lng, src: pin("#c2410c"), label: "HarbourGate · Sydney (our servers)" },
  ...TRADE_LANES.map((l) => ({ lat: l.start.lat, lng: l.start.lng, src: pin("#0e7490"), label: l.start.label })),
];

export function PortGlobe() {
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="relative mx-auto aspect-square w-full max-w-xl">
      <Globe3D
        markers={MARKERS}
        config={{ atmosphereColor: "#fbbf24", atmosphereIntensity: 14, bumpScale: 4, autoRotateSpeed: 0.35 }}
        onMarkerHover={(m) => setHover(m?.label ?? null)}
      />
      <p className="pointer-events-none absolute inset-x-0 bottom-2 text-center font-mono text-xs text-accent">
        {hover ?? "Hover a port"}
      </p>
    </div>
  );
}
