"use client";

/**
 * NetworkSimulation — animated walkthrough of Project 08's network.
 *
 * Packets travel along the real architecture. Allowed traffic reaches its
 * destination; blocked traffic stops at the exact layer that blocks it.
 *
 * Every scenario is labelled SIMULATED unless `live` results (from the app
 * tier's /api/checks/latest) say otherwise: LIVE · VERIFIED or LIVE · CHECK FAILED.
 * Colours come from Tailwind classes, so it follows the light/dark theme.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { REGION } from "@/lib/project";
import { onSoundChange, playSeize, setSoundEnabled, soundEnabled } from "@/lib/seize-sound";

type Pt = [number, number];

export type ScenarioId =
  | "visitor-web"
  | "web-app"
  | "attacker-ssh"
  | "attacker-app"
  | "app-internet"
  | "app-s3-read"
  | "app-s3-write"
  | "admin-eice";

export type LiveResults = Partial<Record<ScenarioId, "PASS" | "FAIL">>;

type Scenario = {
  id: ScenarioId;
  title: string;
  actor: "visitor" | "attacker" | "app" | "admin";
  port: string;
  path: Pt[];
  allowed: boolean;
  stoppedBy?: string;
  explain: string;
};

const W = 1000;
const H = 600;

const BOX = {
  visitor: { x: 24, y: 114, w: 130, h: 48, label: "Shipping agent", sub: "on the internet" },
  attacker: { x: 24, y: 288, w: 130, h: 48, label: "Smuggler", sub: "on the internet" },
  admin: { x: 24, y: 470, w: 130, h: 48, label: "Customs officer", sub: "AWS sign-in" },
  igw: { x: 176, y: 176, w: 48, h: 40, label: "IGW", sub: "" },
  web: { x: 340, y: 112, w: 216, h: 52, label: "Gatehouse · Nginx", sub: "p08-web · berth 80" },
  app: { x: 340, y: 300, w: 216, h: 52, label: "Clearance engine", sub: "p08-app · berth 5000" },
  eice: { x: 216, y: 468, w: 120, h: 52, label: "Officer door", sub: "Instance Connect" },
  s3ep: { x: 380, y: 420, w: 176, h: 52, label: "Private service road", sub: "S3 gateway endpoint" },
  bucket: { x: 816, y: 420, w: 150, h: 52, label: "Manifest vault", sub: "S3 · app/* read-only" },
} as const;
type BoxKey = keyof typeof BOX;

const SCENARIOS: Scenario[] = [
  {
    id: "visitor-web",
    title: "Shipping agent opens the tracking portal",
    actor: "visitor",
    port: "TCP 80",
    path: [[154, 138], [176, 196], [224, 196], [448, 196], [448, 166]],
    allowed: true,
    explain: "The harbour mouth (Internet Gateway) lets the truck in, and the gatehouse checkpoint (p08-sg-web) accepts port 80 from anyone.",
  },
  {
    id: "web-app",
    title: "Gatehouse asks customs for clearance",
    actor: "visitor",
    port: "TCP 5000",
    path: [[448, 166], [448, 196], [448, 300]],
    allowed: true,
    explain: "Nginx forwards /api into the bonded zone. The customs checkpoint (p08-sg-app) accepts port 5000 only from the gatehouse badge (p08-sg-web).",
  },
  {
    id: "attacker-ssh",
    title: "Smuggler tries the officers\u2019 key (SSH) at the gatehouse",
    actor: "attacker",
    port: "TCP 22",
    path: [[154, 312], [176, 196], [224, 196], [448, 196], [448, 180]],
    allowed: false,
    stoppedBy: "Gatehouse checkpoint (p08-sg-web)",
    explain: "No rule lets port 22 in from the sea. The officers\u2019 key only works through the officer door (Instance Connect Endpoint).",
  },
  {
    id: "attacker-app",
    title: "Smuggler sails straight for the bonded zone",
    actor: "attacker",
    port: "TCP 5000",
    path: [[154, 312], [176, 196], [224, 196], [640, 196], [640, 226]],
    allowed: false,
    stoppedBy: "Bonded zone has no public address",
    explain: "The clearance engine has no public IP, so there is no dock to sail to. Even inside the port, only the gatehouse may use berth 5000.",
  },
  {
    id: "app-internet",
    title: "Cargo tries to leave the bonded zone for the open sea",
    actor: "app",
    port: "TCP 443",
    path: [[556, 326], [700, 326], [700, 232]],
    allowed: false,
    stoppedBy: "No road out (p08-rt-private)",
    explain: "The bonded zone\u2019s road map has no 0.0.0.0/0 route and there is no NAT Gateway. Malware inside can\u2019t phone a ship offshore.",
  },
  {
    id: "app-s3-read",
    title: "Customs reads manifests from the vault",
    actor: "app",
    port: "HTTPS 443",
    path: [[448, 352], [448, 446], [816, 446]],
    allowed: true,
    explain: "The trip uses the private service road (S3 gateway endpoint), never the sea. The clearance badge (IAM role) allows s3:GetObject on app/*.",
  },
  {
    id: "app-s3-write",
    title: "Hijacked engine tries to forge a manifest",
    actor: "app",
    port: "HTTPS 443",
    path: [[448, 352], [448, 446], [804, 446]],
    allowed: false,
    stoppedBy: "Clearance badge (p08-app-role)",
    explain: "The badge is read-only. s3:PutObject returns AccessDenied, so even a hijacked engine can\u2019t change what a container holds.",
  },
  {
    id: "admin-eice",
    title: "Customs officer signs in for an inspection",
    actor: "admin",
    port: "TCP 22",
    path: [[154, 494], [276, 494], [276, 326], [340, 326]],
    allowed: true,
    explain: "The officer proves who they are with IAM, and the officer door (Instance Connect Endpoint) opens SSH. Every entry is logged.",
  },
];

const ACTOR_COLOR: Record<Scenario["actor"], string> = {
  visitor: "#06b6d4",
  attacker: "#f43f5e",
  app: "#f97316",
  admin: "#eab308",
};

const ENDPOINT_OF: Partial<Record<ScenarioId, BoxKey>> = {
  "visitor-web": "web",
  "web-app": "app",
  "app-s3-read": "bucket",
  "admin-eice": "app",
};

function segLengths(pts: Pt[]) {
  const lens: number[] = [];
  for (let i = 1; i < pts.length; i++) lens.push(Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return lens;
}

function walk(pts: Pt[], t: number): { at: Pt; travelled: Pt[] } {
  const lens = segLengths(pts);
  const total = lens.reduce((a, b) => a + b, 0);
  let remaining = Math.max(0, Math.min(1, t)) * total;
  const travelled: Pt[] = [pts[0]];
  for (let i = 0; i < lens.length; i++) {
    if (remaining <= lens[i]) {
      const f = lens[i] === 0 ? 0 : remaining / lens[i];
      const at: Pt = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
      travelled.push(at);
      return { at, travelled };
    }
    remaining -= lens[i];
    travelled.push(pts[i + 1]);
  }
  return { at: pts[pts.length - 1], travelled };
}

const toPoints = (pts: Pt[]) => pts.map((p) => p.join(",")).join(" ");

type LogEntry = { key: number; time: string; scenario: Scenario };

/** Sound toggle shared with the hero (see lib/seize-sound.ts). */
function useSeizeSound() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(soundEnabled());
    return onSoundChange(() => setOn(soundEnabled()));
  }, []);
  const toggle = useCallback(() => setSoundEnabled(!soundEnabled()), []);
  return { on, toggle, play: playSeize };
}

export function NetworkSimulation({ live, className = "" }: { live?: LiveResults; className?: string }) {
  const [index, setIndex] = useState(0);
  const [t, setT] = useState(0);
  const [phase, setPhase] = useState<"moving" | "result">("moving");
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [log, setLog] = useState<LogEntry[]>([]);
  const logKey = useRef(0);
  const sound = useSeizeSound();

  const scenario = SCENARIOS[index];
  const color = ACTOR_COLOR[scenario.actor];
  const totalLen = useMemo(() => segLengths(scenario.path).reduce((a, b) => a + b, 0), [scenario]);

  const goTo = useCallback((i: number) => {
    setIndex(i);
    setT(0);
    setPhase("moving");
  }, []);

  useEffect(() => {
    if (!playing || phase !== "moving") return;
    let raf = 0;
    let last = performance.now();
    const pxPerSec = 260 * speed;
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setT((prev) => {
        const next = prev + (dt * pxPerSec) / totalLen;
        if (next >= 1) {
          setPhase("result");
          return 1;
        }
        return next;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, phase, speed, totalLen]);

  useEffect(() => {
    if (phase !== "result") return;
    if (!scenario.allowed) sound.play();
    logKey.current += 1;
    const entry: LogEntry = {
      key: logKey.current,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }),
      scenario,
    };
    setLog((l) => [entry, ...l].slice(0, 8));
    if (!playing) return;
    const id = setTimeout(() => goTo((index + 1) % SCENARIOS.length), 2200 / speed);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const { at, travelled } = walk(scenario.path, t);
  const allowedCount = log.filter((e) => e.scenario.allowed).length;
  const blockedCount = log.length - allowedCount;
  const arrived = phase === "result";
  const liveState = live?.[scenario.id];

  return (
    <div
      className={`dark w-full rounded-2xl border border-white/10 bg-[#070d17] p-4 text-white shadow-2xl shadow-black/30 md:p-6 ${className}`}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-accent">Harbour simulation</p>
          <h3 className="text-lg font-semibold md:text-xl">
            Scenario {index + 1} / {SCENARIOS.length}: {scenario.title}
          </h3>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-emerald-100 px-3 py-1 font-mono text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
            ✓ Cleared {allowedCount}
          </span>
          <span className="rounded-full bg-rose-100 px-3 py-1 font-mono text-rose-800 dark:bg-rose-500/10 dark:text-rose-300">
            ✕ Blocked {blockedCount}
          </span>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="relative overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 dark:border-white/5 dark:bg-ink">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Animated network simulation">
            <defs>
              <filter id="sim-glow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="5" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <pattern id="sim-grid" width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M20 0H0V20" fill="none" className="stroke-black/[0.05] dark:stroke-white/[0.05]" />
              </pattern>
            </defs>
            <rect width={W} height={H} fill="url(#sim-grid)" />

            <text x={24} y={84} fontSize="13" fontWeight={600} letterSpacing="2" className="fill-neutral-500">
              OPEN SEA
            </text>
            <rect x={200} y={52} width={600} height={524} rx={14} fill="none" strokeDasharray="8 6" className="stroke-neutral-400 dark:stroke-neutral-600" />
            <text x={216} y={74} fontSize="13" fontWeight={600} className="fill-neutral-600 dark:fill-neutral-400">
              Port perimeter · p08-vpc · 10.0.0.0/16 · {REGION.code}
            </text>

            <rect x={316} y={84} width={464} height={96} rx={12} fill="#0ea5e9" fillOpacity={0.06} stroke="#0ea5e9" strokeOpacity={0.45} />
            <text x={572} y={104} fontSize="12" fontWeight={600} className="fill-sky-700 dark:fill-sky-300">
              Gate zone · public subnet 10.0.1.0/24
            </text>

            <rect x={208} y={228} width={572} height={340} rx={12} fill="#8b5cf6" fillOpacity={0.06} stroke="#8b5cf6" strokeOpacity={0.45} />
            <text x={224} y={250} fontSize="12" fontWeight={600} className="fill-violet-700 dark:fill-violet-300">
              Bonded customs zone · private 10.0.2.0/24
            </text>
            <text x={224} y={266} fontSize="11" className="fill-neutral-500">
              no public addresses · no road to the sea
            </text>

            <rect x={328} y={100} width={240} height={76} rx={14} fill="none" strokeOpacity={0.6} strokeDasharray="4 4" className="stroke-accent" />
            <text x={572} y={170} fontSize="10.5" className="fill-accent">checkpoint sg-web: 80 · 22←door</text>
            <rect x={328} y={288} width={240} height={76} rx={14} fill="none" strokeOpacity={0.6} strokeDasharray="4 4" className="stroke-accent" />
            <text x={572} y={358} fontSize="10.5" className="fill-accent">checkpoint sg-app: 5000←gate · 22←door</text>

            <polyline points={toPoints(scenario.path)} fill="none" stroke={color} strokeOpacity={0.25} strokeWidth={2} strokeDasharray="6 6" />
            <polyline points={toPoints(travelled)} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" filter="url(#sim-glow)" />

            {(Object.keys(BOX) as BoxKey[]).map((k) => (
              <Node key={k} k={k} active={arrived && scenario.allowed && ENDPOINT_OF[scenario.id] === k} />
            ))}

            {!arrived && (
              <g filter="url(#sim-glow)">
                <rect x={at[0] - 13} y={at[1] - 7} width={26} height={14} rx={2} fill={color} />
                <path d={`M${at[0] - 8} ${at[1] - 4}v8M${at[0] - 3} ${at[1] - 4}v8M${at[0] + 2} ${at[1] - 4}v8M${at[0] + 7} ${at[1] - 4}v8`} stroke="#000" strokeOpacity={0.3} strokeWidth={1.5} />
              </g>
            )}

            <AnimatePresence>
              {arrived && (
                <motion.g
                  key={`${scenario.id}-${index}`}
                  initial={{ opacity: 0, scale: 0.4 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ type: "spring", stiffness: 300, damping: 18 }}
                  style={{ transformOrigin: `${at[0]}px ${at[1]}px` }}
                >
                  <motion.circle
                    cx={at[0]}
                    cy={at[1]}
                    fill="none"
                    stroke={scenario.allowed ? "#10b981" : "#f43f5e"}
                    strokeWidth={2}
                    initial={{ r: 10, opacity: 1 }}
                    animate={{ r: 34, opacity: 0 }}
                    transition={{ duration: 1, repeat: Infinity }}
                  />
                  <circle cx={at[0]} cy={at[1]} r={15} fill={scenario.allowed ? "#10b981" : "#f43f5e"} />
                  <text x={at[0]} y={at[1] + 6} textAnchor="middle" fontSize="18" fontWeight={700} fill="#fff">
                    {scenario.allowed ? "✓" : "✕"}
                  </text>
                </motion.g>
              )}
            </AnimatePresence>
          </svg>
        </div>

        <div className="flex flex-col gap-3">
          <AnimatePresence mode="wait">
            <motion.div
              key={scenario.id + phase}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
              className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-white/10 dark:bg-white/[0.03]"
            >
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="rounded-md px-2 py-0.5 font-mono text-xs" style={{ background: `${color}22`, color }}>
                  {scenario.actor}
                </span>
                <span className="font-mono text-xs text-neutral-500">{scenario.port}</span>
                <LiveBadge state={liveState} />
              </div>
              {arrived ? (
                <>
                  <p className={`text-base font-semibold ${scenario.allowed ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                    {scenario.allowed ? "CLEARED" : `STOPPED at ${scenario.stoppedBy}`}
                  </p>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">{scenario.explain}</p>
                </>
              ) : (
                <p className="text-sm text-neutral-500">Cargo in transit…</p>
              )}
            </motion.div>
          </AnimatePresence>

          <div className="min-h-[180px] flex-1 rounded-xl border border-neutral-200 bg-neutral-900 p-3 font-mono text-xs dark:border-white/10 dark:bg-ink">
            <p className="mb-2 text-neutral-500">$ tail -f harbour-gate.log</p>
            <ul className="space-y-1">
              <AnimatePresence initial={false}>
                {log.map((e) => (
                  <motion.li key={e.key} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} className="flex gap-2">
                    <span className="shrink-0 text-neutral-500">{e.time}</span>
                    <span className={`shrink-0 ${e.scenario.allowed ? "text-emerald-400" : "text-rose-400"}`}>
                      {e.scenario.allowed ? "CLEAR" : "BLOCK"}
                    </span>
                    <span className="truncate text-neutral-200">{e.scenario.title}</span>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          onClick={() => setPlaying((p) => !p)}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 dark:text-ink"
        >
          {playing ? "Pause" : "Play"}
        </button>
        <button
          onClick={sound.toggle}
          aria-pressed={sound.on}
          title="Plays the 'Seize the ship' clip whenever cargo is blocked"
          className={`rounded-lg border px-3 py-2 text-sm ${sound.on ? "border-amber-400/60 bg-amber-400/10 text-amber-300" : "border-white/15 text-neutral-300 hover:bg-white/5"}`}
        >
          {sound.on ? "🔊 Sound on" : "🔇 Sound off"}
        </button>
        <button
          onClick={() => goTo(index)}
          className="rounded-lg border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:border-white/15 dark:hover:bg-white/5"
        >
          Replay
        </button>
        <select
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
          className="rounded-lg border border-neutral-300 bg-white px-2 py-2 text-sm dark:border-white/15 dark:bg-ink"
          aria-label="Speed"
        >
          <option value={0.5}>0.5×</option>
          <option value={1}>1×</option>
          <option value={2}>2×</option>
        </select>
        <div className="ml-auto flex flex-wrap gap-1.5">
          {SCENARIOS.map((s, i) => (
            <button
              key={s.id}
              onClick={() => goTo(i)}
              title={s.title}
              className={`h-8 min-w-8 rounded-md px-2 font-mono text-xs transition ${
                i === index
                  ? "bg-neutral-900 text-white dark:bg-white dark:text-black"
                  : "border border-neutral-300 text-neutral-700 hover:bg-neutral-100 dark:border-white/15 dark:text-neutral-300 dark:hover:bg-white/5"
              }`}
            >
              <span className={s.allowed ? "text-emerald-500" : "text-rose-500"}>{s.allowed ? "✓" : "✕"}</span> {i + 1}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Node({ k, active }: { k: BoxKey; active: boolean }) {
  const b = BOX[k];
  const cx = b.x + b.w / 2;
  const small = k === "igw";
  return (
    <g>
      <motion.rect
        x={b.x}
        y={b.y}
        width={b.w}
        height={b.h}
        rx={10}
        className={active ? "fill-white stroke-accent dark:fill-surface" : "fill-white stroke-neutral-300 dark:fill-surface dark:stroke-neutral-600"}
        strokeWidth={active ? 2.5 : 1.25}
        animate={active ? { strokeOpacity: [1, 0.4, 1] } : { strokeOpacity: 1 }}
        transition={{ duration: 0.8, repeat: active ? Infinity : 0 }}
      />
      <text
        x={cx}
        y={small ? b.y + b.h / 2 + 4 : b.y + 22}
        textAnchor="middle"
        fontSize={small ? 12 : 14}
        fontWeight={600}
        className="fill-neutral-900 dark:fill-neutral-50"
      >
        {b.label}
      </text>
      {b.sub && (
        <text x={cx} y={b.y + 40} textAnchor="middle" fontSize="11" className="fill-neutral-500 dark:fill-neutral-400">
          {b.sub}
        </text>
      )}
    </g>
  );
}

function LiveBadge({ state }: { state?: "PASS" | "FAIL" }) {
  if (state === "PASS")
    return (
      <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
        LIVE · VERIFIED
      </span>
    );
  if (state === "FAIL")
    return (
      <span className="rounded-md bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-800 dark:bg-rose-500/15 dark:text-rose-300">
        LIVE · CHECK FAILED
      </span>
    );
  return (
    <span className="rounded-md bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600 dark:bg-white/5 dark:text-neutral-400">
      SIMULATED
    </span>
  );
}

export default NetworkSimulation;
