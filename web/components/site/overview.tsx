"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { useTheme } from "next-themes";
import { IconArrowRight, IconScan, IconSpeedboat, IconVolume, IconVolumeOff, IconRoadOff, IconBadge, IconLock, IconShip } from "@tabler/icons-react";
import { CardBody, CardContainer, CardItem } from "@/components/ui/3d-card";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { TextFlippingBoard } from "@/components/ui/text-flipping-board";
import { EncryptedText } from "@/components/ui/encrypted-text";
import WorldMap from "@/components/ui/world-map";
import { LiveStatus } from "@/components/site/live-status";
import { NetworkSimulation, type LiveResults } from "@/components/site/network-simulation";
import { onSoundChange, playSeize, setSoundEnabled, soundEnabled } from "@/lib/seize-sound";
import { api, type HistoryResponse, type RunResponse } from "@/lib/api";
import { BOARD_DESIGN, CHECK_TO_SCENARIO, PROJECT, REGION, TICKER, TRADE_LANES } from "@/lib/project";

// WebGL background: browser only.
const BackgroundCubesGrid = dynamic(
  () => import("@/components/ui/background-cubes-grid").then((m) => m.BackgroundCubesGrid),
  { ssr: false },
);

function useIsDark() {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return { mounted, isDark: resolvedTheme === "dark" };
}

/* ------------------------------------------------------------------ */
/* Hero: real-time 3D container terminal                                */
/* ------------------------------------------------------------------ */

const Harbour3D = dynamic(() => import("@/components/site/harbour-3d"), { ssr: false });

export function Hero() {
  const { mounted, isDark } = useIsDark();
  const [lastRun, setLastRun] = useState<{ passed: number; total: number } | null>(null);
  const [lens, setLens] = useState(false);
  const [attack, setAttack] = useState(0);
  const [running, setRunning] = useState(false);
  const [seized, setSeized] = useState(0);
  const [toast, setToast] = useState(false);
  const [sound, setSound] = useState(true);

  useEffect(() => {
    setSound(soundEnabled());
    return onSoundChange(() => setSound(soundEnabled()));
  }, []);

  const launch = () => {
    if (running) return;
    setRunning(true);
    setAttack((n) => n + 1);
  };
  const onSeized = useCallback(() => {
    playSeize();
    setSeized((n) => n + 1);
    setToast(true);
    window.setTimeout(() => setToast(false), 3200);
  }, []);
  const onAttackEnd = useCallback(() => setRunning(false), []);

  useEffect(() => {
    api<HistoryResponse>("/checks/history", { timeoutMs: 5000 })
      .then((h) => {
        const r = h.runs[0];
        if (r) setLastRun({ passed: r.passed, total: r.passed + r.failed });
      })
      .catch(() => {});
  }, []);

  return (
    <section className="relative isolate h-[calc(100svh-3.5rem)] min-h-[680px] overflow-hidden bg-[#0a111c] text-neutral-900 dark:text-white">
      {/* gradient fallback while WebGL loads */}
      <div className="absolute inset-0 -z-20 bg-gradient-to-b from-[#bcd0e2] to-[#e8edf1] dark:from-[#01040b] dark:to-[#0a111c]" />
      {mounted && (
        <Harbour3D
          key={isDark ? "night" : "day"}
          night={isDark}
          lens={lens}
          attack={attack}
          onSeized={onSeized}
          onAttackEnd={onAttackEnd}
          className="absolute inset-0 -z-10"
        />
      )}

      {/* scrims for legibility */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#eef2f6]/90 via-[#eef2f6]/45 to-transparent dark:from-[#02060d]/90 dark:via-[#02060d]/45" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-page to-transparent" />

      <div className="relative mx-auto flex h-full max-w-7xl flex-col justify-center px-6 pb-52 pt-10 md:px-10">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          className="max-w-2xl"
        >
          <p className="inline-flex items-center gap-2.5 rounded-full border border-black/10 bg-white/50 px-3 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-neutral-700 backdrop-blur dark:border-white/15 dark:bg-white/5 dark:text-neutral-300">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            {PROJECT.port} · Terminal 4 · {REGION.code}
          </p>

          <h1 className="mt-6 text-5xl font-semibold leading-[1.02] tracking-[-0.035em] md:text-7xl">
            No cargo leaves
            <br />
            <span className="text-accent">
              <EncryptedText text="unsealed." revealDelayMs={80} />
            </span>
          </h1>

          <p className="mt-6 max-w-xl text-base leading-relaxed text-neutral-700 md:text-lg dark:text-neutral-300">
            {PROJECT.brand} is a zero-egress customs network running live on AWS. Shippers reach one public gatehouse.
            The clearance engine sits in a bonded zone with no route to the internet, and proves it on demand.
          </p>

          <div className="mt-9 flex flex-wrap gap-3">
            <Link
              href="/console"
              className="group inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
            >
              Run a live inspection <IconArrowRight size={16} className="transition group-hover:translate-x-0.5" />
            </Link>
            <a
              href="#simulation"
              className="inline-flex items-center gap-2 rounded-lg border border-black/15 bg-white/40 px-5 py-3 text-sm font-semibold backdrop-blur transition hover:bg-white/70 dark:border-white/20 dark:bg-white/5 dark:hover:bg-white/10"
            >
              See how a smuggler is stopped
            </a>
          </div>
        </motion.div>
      </div>

      {/* interactive controls */}
      <motion.div
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.8, delay: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="absolute right-4 top-6 z-10 w-[17rem] md:right-10 md:top-10"
      >
        <div className="dark rounded-2xl border border-white/15 bg-black/55 p-3 text-white shadow-2xl backdrop-blur-xl">
          <p className="px-1 pb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-white/50">Interactive harbour</p>
          <button
            onClick={launch}
            disabled={running}
            className="group flex w-full items-center justify-between rounded-xl bg-red-600 px-4 py-3 text-left text-sm font-semibold transition hover:bg-red-500 disabled:cursor-wait disabled:bg-red-900"
          >
            <span>
              {running ? "Smuggler inbound…" : "Launch a smuggler"}
              <span className="block text-[11px] font-normal text-white/70">Try to land at the bonded quay</span>
            </span>
            <IconSpeedboat size={22} className={running ? "animate-pulse" : "transition group-hover:translate-x-0.5"} />
          </button>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              onClick={() => setLens((v) => !v)}
              aria-pressed={lens}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                lens ? "border-cyan-300/60 bg-cyan-400/15 text-cyan-200" : "border-white/15 hover:bg-white/10"
              }`}
            >
              <IconScan size={15} /> Security lens
            </button>
            <button
              onClick={() => setSoundEnabled(!sound)}
              aria-pressed={sound}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                sound ? "border-amber-300/60 bg-amber-400/15 text-amber-200" : "border-white/15 hover:bg-white/10"
              }`}
            >
              {sound ? <IconVolume size={15} /> : <IconVolumeOff size={15} />} Sound
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 font-mono text-[11px] text-white/60">
            <span>Smugglers seized</span>
            <span className="text-base font-semibold tabular-nums text-red-400">{seized}</span>
          </div>
          {lens && (
            <div className="mt-2 space-y-1 rounded-xl bg-white/5 px-3 py-2 text-[11px] text-white/70">
              <p><span className="mr-1.5 inline-block h-2 w-2 rounded-sm bg-cyan-400" />Public subnet · gate zone</p>
              <p><span className="mr-1.5 inline-block h-2 w-2 rounded-sm bg-amber-400" />Private subnet · bonded zone</p>
              <p><span className="mr-1.5 inline-block h-2 w-2 rounded-sm bg-green-400" />Allowed traffic (packets)</p>
              <p><span className="mr-1.5 inline-block h-2 w-2 rounded-sm bg-red-500" />Checkpoint · p08-sg-app</p>
            </div>
          )}
        </div>
      </motion.div>

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, scale: 1.6, rotate: -8 }}
            animate={{ opacity: 1, scale: 1, rotate: -4 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: "spring", stiffness: 300, damping: 16 }}
            className="pointer-events-none absolute left-1/2 top-[42%] z-20 -translate-x-1/2 text-center md:left-[58%]"
          >
            <div className="rounded-lg border-4 border-red-500 bg-black/70 px-8 py-4 shadow-[0_0_80px_rgb(239_68_68/0.55)] backdrop-blur">
              <p className="text-4xl font-black uppercase tracking-[0.15em] text-red-500 md:text-6xl">Seized</p>
              <p className="mt-1 font-mono text-xs uppercase tracking-[0.2em] text-white/80">Stopped at checkpoint p08-sg-app</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* operations bar */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
        className="absolute inset-x-0 bottom-24 px-4 md:px-10 lg:bottom-10"
      >
        <LiquidGlass
          radius={16}
          tint={0.12}
          className="mx-auto max-w-7xl"
          contentClassName="grid grid-cols-2 divide-black/10 md:grid-cols-5 md:divide-x dark:divide-white/10"
        >
          <Metric label="Clearance engine">
            <LiveStatus compact />
          </Metric>
          <Metric label="Last inspection" value={lastRun ? `${lastRun.passed}/${lastRun.total} passed` : "No run yet"} />
          <Metric label="Public entry points" value="1 · HTTP :80" />
          <Metric label="Routes to the internet" value="0 from bonded zone" />
          <Metric label="NAT gateways" value="0 · ~US$33/mo saved" />
        </LiquidGlass>
      </motion.div>
    </section>
  );
}

function Metric({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className="px-5 py-4">
      <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-600 dark:text-neutral-400">{label}</p>
      <div className="mt-1.5 font-mono text-sm font-medium">{children ?? value}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Ticker                                                               */
/* ------------------------------------------------------------------ */

export function Ticker() {
  const items = [...TICKER, ...TICKER];
  return (
    <div className="dark relative flex items-stretch overflow-hidden border-y border-white/10 bg-[#050b15] text-neutral-300">
      <div className="z-10 flex shrink-0 items-center gap-2 border-r border-white/10 bg-[#050b15] px-5 font-mono text-[11px] uppercase tracking-[0.18em] text-amber-300">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-300" /> Port ops
      </div>
      <div className="flex w-max animate-marquee items-center gap-10 whitespace-nowrap py-3 pl-10 font-mono text-[11px] tracking-[0.16em]">
        {items.map((t, i) => (
          <span key={i} className="flex items-center gap-10">
            {t}
            <span className="h-1 w-1 rounded-full bg-white/25" />
          </span>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Departure board                                                      */
/* ------------------------------------------------------------------ */

function useClock() {
  const [now, setNow] = useState<string>("");
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function DepartureBoard() {
  const [boards, setBoards] = useState<string[]>(BOARD_DESIGN);
  const [i, setI] = useState(0);
  const now = useClock();
  const { mounted, isDark } = useIsDark();

  useEffect(() => {
    api<HistoryResponse>("/checks/history", { timeoutMs: 5000 })
      .then((h) => {
        const last = h.runs[0];
        if (!last) return;
        const total = last.passed + last.failed;
        const ok = last.failed === 0;
        const live = `${ok ? "{G}" : "{R}"} LAST INSPECTION\n${last.passed} OF ${total} CHECKS PASS\n${
          ok ? "HARBOUR SECURE" : "SEE CONTROL TOWER"
        }`;
        setBoards([live, ...BOARD_DESIGN]);
      })
      .catch(() => {
        /* app tier not reachable: keep design messages */
      });
  }, []);

  useEffect(() => {
    const id = setInterval(() => setI((n) => (n + 1) % boards.length), 6500);
    return () => clearInterval(id);
  }, [boards.length]);

  return (
    <div className="relative isolate overflow-hidden rounded-3xl border border-neutral-900/10 px-4 py-16 md:px-10 dark:border-white/10">
      {/* stacked-container field behind the board */}
      {mounted &&
        (isDark ? (
          <BackgroundCubesGrid key="d" variant="perspective" waveColor="#fbbf24" baseColor="#0b1a2e" backgroundColor="#040b16" className="absolute inset-0 -z-20 opacity-70" />
        ) : (
          <BackgroundCubesGrid key="l" topColor="#efebe4" leftColor="#d6cfc4" rightColor="#c7d3d9" glowColor="#fb923c" className="absolute inset-0 -z-20 opacity-80" />
        ))}
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,transparent_15%,var(--page)_80%)]" />

      {/* board housing */}
      <div className="mx-auto w-fit rounded-xl bg-gradient-to-b from-[#2a2f36] to-[#15181c] p-2 shadow-[0_30px_80px_-20px_rgb(0_0_0/0.6),inset_0_1px_0_rgb(255_255_255/0.08)]">
        <div className="flex items-center justify-between rounded-t-lg border-b border-black/60 bg-[#0d0f12] px-5 py-2.5 font-mono text-[11px] uppercase tracking-[0.2em] text-neutral-400">
          <span>Terminal 4 · Gate status</span>
          <span className="tabular-nums text-amber-300">{now || "--:--:--"}</span>
        </div>
        <div className="rounded-b-lg bg-black p-3">
          <TextFlippingBoard text={boards[i % boards.length]} />
        </div>
        <div className="flex justify-between px-3 pt-2">
          {[0, 1, 2, 3].map((k) => (
            <span key={k} className="h-1.5 w-1.5 rounded-full bg-neutral-600 shadow-[inset_0_1px_1px_rgb(0_0_0/0.8)]" />
          ))}
        </div>
      </div>
      <p className="mx-auto mt-6 max-w-md text-center text-xs text-neutral-500">
        The first message is read from the latest real inspection run on the private server, when one exists.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Container pillars (3D cards)                                         */
/* ------------------------------------------------------------------ */

const PILLARS = [
  {
    icon: IconShip,
    owner: "MRDU",
    serial: "100801",
    check: "0",
    shell: "#2d5f86",
    title: "Fenced harbour",
    aws: "VPC · 2 subnets",
    text: "A gate zone that faces the sea, and a bonded customs zone that doesn't. Everything else is water.",
  },
  {
    icon: IconLock,
    owner: "MRDU",
    serial: "100802",
    check: "5",
    shell: "#8f2a21",
    title: "Checkpoints, not walls",
    aws: "3 security groups",
    text: "Port 80 to the gatehouse. Port 5000 only from the gatehouse to customs. Officers only through their own door.",
  },
  {
    icon: IconBadge,
    owner: "MRDU",
    serial: "100803",
    check: "0",
    shell: "#2f5a3f",
    title: "One badge, one job",
    aws: "Least-privilege IAM",
    text: "The clearance engine can read manifests and nothing else. No stored keys, and badge tokens expire.",
  },
  {
    icon: IconRoadOff,
    owner: "MRDU",
    serial: "100804",
    check: "6",
    shell: "#5b6168",
    title: "No road to the sea",
    aws: "Zero NAT",
    text: "The bonded zone has no route out. Manifests arrive by a private service road to S3, not the open internet.",
  },
];

export function Pillars() {
  return (
    <div className="grid grid-cols-1 gap-x-6 md:grid-cols-2">
      {PILLARS.map(({ icon: Icon, owner, serial, check, shell, title, aws, text }) => (
        <CardContainer key={title} className="inter-var py-3" containerClassName="py-3">
          <CardBody
            className="group/card relative h-auto w-full overflow-hidden rounded-[3px] text-white shadow-[0_20px_50px_-20px_rgb(0_0_0/0.55)] sm:w-[34rem]"
          >
            <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, ${shell}, color-mix(in srgb, ${shell} 70%, black))` }} />
            {/* corrugation, weathering, corner castings, door gear */}
            <div className="corrugated absolute inset-0 opacity-80" />
            <div className="absolute inset-0 bg-[linear-gradient(180deg,transparent_60%,rgb(60_35_15/0.35))]" />
            {["left-0 top-0", "right-0 top-0", "left-0 bottom-0", "right-0 bottom-0"].map((p) => (
              <span key={p} className={`absolute ${p} h-4 w-5 bg-black/45`} />
            ))}
            <div className="absolute inset-y-0 left-0 w-2 bg-black/25" />
            <div className="absolute inset-y-0 right-0 w-2 bg-black/25" />
            {[0, 1].map((k) => (
              <div key={k} className="absolute inset-y-5 w-1.5 rounded-full bg-black/30" style={{ right: 36 + k * 30 }}>
                <span className="absolute top-1/2 -left-1.5 h-1.5 w-4 rounded bg-black/40" />
              </div>
            ))}

            <div className="relative px-7 py-6 pr-24">
              <CardItem translateZ="30" className="flex items-baseline gap-3 font-mono uppercase text-white/90">
                <span className="text-lg font-bold tracking-[0.12em]">{owner}</span>
                <span className="text-lg tracking-[0.12em]">{serial}</span>
                <span className="grid h-6 w-6 place-items-center border border-white/80 text-sm">{check}</span>
                <span className="ml-2 text-xs text-white/70">45G1</span>
              </CardItem>
              <CardItem translateZ="55" className="mt-6 flex items-center gap-3">
                <Icon size={26} stroke={1.5} className="text-white/90" />
                <span className="text-2xl font-semibold tracking-tight">{title}</span>
              </CardItem>
              <CardItem as="p" translateZ="40" className="mt-3 max-w-sm text-sm leading-relaxed text-white/80">
                {text}
              </CardItem>
              <CardItem
                translateZ={70}
                className="mt-6 inline-flex items-center gap-2 rounded-sm bg-[#f4efe2] px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-neutral-900 shadow"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-600" /> Seal intact · {aws}
              </CardItem>
            </div>
          </CardBody>
        </CardContainer>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Trade lanes (world map)                                              */
/* ------------------------------------------------------------------ */

export function TradeLanes() {
  const { isDark } = useIsDark();
  return (
    <div className="overflow-hidden rounded-2xl border border-neutral-900/10 bg-surface dark:border-white/10">
      <div className="flex items-center justify-between border-b border-neutral-900/10 px-5 py-3 font-mono text-[11px] uppercase tracking-[0.18em] text-neutral-500 dark:border-white/10">
        <span>Inbound trade lanes</span>
        <span className="text-accent">{TRADE_LANES.length} routes → {REGION.name}</span>
      </div>
      <div className="grid lg:grid-cols-[1fr_300px]">
        <div className="p-4">
          <WorldMap dots={TRADE_LANES} lineColor={isDark ? "#fbbf24" : "#c2410c"} />
        </div>
        <ul className="divide-y divide-neutral-900/10 border-t border-neutral-900/10 text-sm lg:border-l lg:border-t-0 dark:divide-white/10 dark:border-white/10">
          {TRADE_LANES.map((l, i) => (
            <li key={l.start.label} className="flex items-center justify-between px-5 py-3">
              <span className="flex items-center gap-3">
                <span className="font-mono text-[11px] text-neutral-400">{String(i + 1).padStart(2, "0")}</span>
                {l.start.label}
              </span>
              <span className="font-mono text-[11px] text-accent">SYD</span>
            </li>
          ))}
          <li className="px-5 py-4 text-xs leading-relaxed text-neutral-500">
            Every lane ends at one gatehouse in {REGION.name} ({REGION.code}), where the real servers run.
          </li>
        </ul>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Live simulation                                                      */
/* ------------------------------------------------------------------ */

export function LiveSimulation() {
  const [live, setLive] = useState<LiveResults | undefined>(undefined);

  useEffect(() => {
    api<RunResponse>("/checks/latest", { timeoutMs: 5000 })
      .then((run) => {
        const map: LiveResults = {};
        for (const r of run.results) {
          const scenario = CHECK_TO_SCENARIO[r.id as keyof typeof CHECK_TO_SCENARIO];
          if (scenario) map[scenario] = r.status;
        }
        setLive(map);
      })
      .catch(() => setLive(undefined));
  }, []);

  return <NetworkSimulation live={live} />;
}
