"use client";

/**
 * IncidentFiles — the STRIDE threat model as a stack of customs case files.
 * Click a file and it expands (shared-layout animation) into the full case:
 * the story, the threat in security terms, the control that stops it, and
 * the test that proves it. Adapted from Aceternity's expandable-card pattern.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconFolderOpen, IconX, IconShieldCheck, IconTestPipe, IconAlertTriangle } from "@tabler/icons-react";
import { useOutsideClick } from "@/hooks/use-outside-click";
import { INCIDENT_STORY, THREATS } from "@/lib/project";

type Incident = (typeof THREATS)[number] & (typeof INCIDENT_STORY)[number];

const INCIDENTS: Incident[] = THREATS.map((t, i) => ({ ...t, ...INCIDENT_STORY[i] }));

export function IncidentFiles({ limit }: { limit?: number }) {
  const [active, setActive] = useState<Incident | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback(() => setActive(null), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.body.style.overflow = active ? "hidden" : "auto";
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, close]);

  useOutsideClick(ref, close);

  const list = limit ? INCIDENTS.slice(0, limit) : INCIDENTS;

  return (
    <>
      <AnimatePresence>
        {active && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm"
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {active && (
          <div className="fixed inset-0 z-[60] grid place-items-center p-4">
            <motion.div
              layoutId={`file-${active.code}-${id}`}
              ref={ref}
              className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-accent/40 bg-surface shadow-2xl"
            >
              <div className="hazard h-2 w-full opacity-80" />
              <button
                onClick={close}
                aria-label="Close"
                className="absolute right-3 top-4 rounded-full bg-neutral-100 p-1.5 hover:bg-neutral-200 dark:bg-white/10 dark:hover:bg-white/20"
              >
                <IconX size={16} />
              </button>
              <div className="p-6">
                <motion.p layoutId={`code-${active.code}-${id}`} className="font-mono text-xs tracking-[0.25em] text-accent">
                  CASE FILE {active.code} · {active.stride.toUpperCase()}
                </motion.p>
                <motion.h3 layoutId={`title-${active.code}-${id}`} className="mt-2 text-2xl font-black">
                  {active.title}
                </motion.h3>
                <motion.p
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.1 }}
                  className="mt-2 italic text-neutral-600 dark:text-neutral-400"
                >
                  “{active.story}”
                </motion.p>
                <motion.dl
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.15 }}
                  className="mt-6 space-y-4 text-sm"
                >
                  <Row icon={<IconAlertTriangle size={18} className="text-rose-500" />} label="In security terms" value={active.threat} />
                  <Row icon={<IconShieldCheck size={18} className="text-emerald-500" />} label="What stops it" value={active.control} />
                  <Row icon={<IconTestPipe size={18} className="text-sea" />} label="How we prove it" value={active.proof} />
                </motion.dl>
                <motion.div
                  initial={{ scale: 2, opacity: 0, rotate: -20 }}
                  animate={{ scale: 1, opacity: 1, rotate: -8 }}
                  transition={{ delay: 0.35, type: "spring", stiffness: 260, damping: 14 }}
                  className="pointer-events-none absolute bottom-6 right-6 rounded-md border-4 border-emerald-500 px-3 py-1 font-black uppercase tracking-widest text-emerald-500 opacity-80"
                >
                  Case closed
                </motion.div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <ul className="mx-auto grid w-full gap-3 md:grid-cols-2">
        {list.map((inc) => (
          <motion.li
            layoutId={`file-${inc.code}-${id}`}
            key={inc.code}
            onClick={() => setActive(inc)}
            whileHover={{ y: -3 }}
            className="group relative cursor-pointer overflow-hidden rounded-xl border border-neutral-200 bg-surface p-4 transition hover:border-accent/60 hover:shadow-lg hover:shadow-accent/10 dark:border-white/10"
          >
            <div className="flex items-start gap-4">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent transition group-hover:rotate-[-6deg]">
                <IconFolderOpen size={24} />
              </div>
              <div className="min-w-0 flex-1">
                <motion.p layoutId={`code-${inc.code}-${id}`} className="font-mono text-[11px] tracking-[0.2em] text-accent">
                  {inc.code} · {inc.stride.toUpperCase()}
                </motion.p>
                <motion.h3 layoutId={`title-${inc.code}-${id}`} className="mt-1 font-bold">
                  {inc.title}
                </motion.h3>
                <p className="mt-1 line-clamp-2 text-sm text-neutral-600 dark:text-neutral-400">{inc.story}</p>
              </div>
              <span className="self-center rounded-full border border-neutral-300 px-3 py-1 text-xs font-semibold transition group-hover:border-accent group-hover:bg-accent group-hover:text-white dark:border-white/20 dark:group-hover:text-ink">
                Open
              </span>
            </div>
          </motion.li>
        ))}
      </ul>
    </>
  );
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <div className="mt-0.5">{icon}</div>
      <div>
        <dt className="text-xs uppercase tracking-wider text-neutral-500">{label}</dt>
        <dd className="mt-0.5">{value}</dd>
      </div>
    </div>
  );
}
