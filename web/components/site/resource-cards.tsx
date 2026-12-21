"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconX, IconAnchor, type Icon as TablerIcon } from "@tabler/icons-react";
import { FollowerPointerCard } from "@/components/ui/following-pointer";
import { PORT_ROLE } from "@/lib/project";

export type ResourceItem = {
  key: string;
  icon: TablerIcon;
  title: string;
  subtitle: string;
  details: { label: string; value: string }[];
  why?: string;
  tone?: "emerald" | "sky" | "violet" | "amber" | "teal" | "rose" | "fuchsia" | "indigo";
};

/** The job each resource does in the port story (design keys, or guessed from a live resource's type). */
function portFor(r: ResourceItem): { name: string; job: string } | undefined {
  if (PORT_ROLE[r.key]) return PORT_ROLE[r.key];
  const s = `${r.subtitle} ${r.title}`.toLowerCase();
  if (s.startsWith("vpc")) return PORT_ROLE.vpc;
  if (s.includes("subnet")) return s.includes("public") ? PORT_ROLE["public-subnet"] : PORT_ROLE["private-subnet"];
  if (s.includes("route table")) return PORT_ROLE.routes;
  if (s.includes("internet gateway")) return { name: "Harbour mouth", job: "The single entrance from the open sea, and only the gate zone has a road to it." };
  if (s.includes("gateway endpoint")) return PORT_ROLE.s3;
  if (s.includes("endpoint")) return PORT_ROLE.eice;
  if (s.includes("security group")) return PORT_ROLE.sg;
  if (s.includes("ec2")) {
    if (s.includes("web")) return { name: "Gatehouse", job: "The public cargo-tracking portal. The only server the sea can reach, on one port." };
    if (s.includes("app")) return { name: "Clearance engine", job: "The customs brain in the bonded zone. No public address, no road out." };
  }
  return undefined;
}

const TONES: Record<NonNullable<ResourceItem["tone"]>, string> = {
  emerald: "from-emerald-400/40 to-emerald-700/40",
  sky: "from-sky-400/40 to-sky-700/40",
  violet: "from-violet-400/40 to-violet-700/40",
  amber: "from-amber-400/40 to-amber-700/40",
  teal: "from-teal-400/40 to-teal-700/40",
  rose: "from-rose-400/40 to-rose-700/40",
  fuchsia: "from-fuchsia-400/40 to-fuchsia-700/40",
  indigo: "from-indigo-400/40 to-indigo-700/40",
};

function useOutsideClick(ref: RefObject<HTMLElement | null>, onOutside: () => void) {
  useEffect(() => {
    const handler = (e: MouseEvent | TouchEvent) => {
      if (!ref.current || ref.current.contains(e.target as Node)) return;
      onOutside();
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("touchstart", handler);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("touchstart", handler);
    };
  }, [ref, onOutside]);
}

function Badge({ item, big = false }: { item: ResourceItem; big?: boolean }) {
  const Icon = item.icon;
  return (
    <div
      className={`flex items-center justify-center bg-gradient-to-br ${TONES[item.tone ?? "amber"]} ${
        big ? "h-32 w-full" : "h-12 w-12 rounded-lg"
      }`}
    >
      <Icon size={big ? 56 : 24} stroke={1.5} className="text-neutral-900 dark:text-white" />
    </div>
  );
}

/** Expandable resource list (adapted from Aceternity's expandable card pattern). */
export function ResourceCards({ items }: { items: ResourceItem[] }) {
  const [active, setActive] = useState<ResourceItem | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setActive(null);
    document.body.style.overflow = active ? "hidden" : "auto";
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  useOutsideClick(ref, () => setActive(null));

  return (
    <>
      <AnimatePresence>
        {active && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/40 dark:bg-black/60"
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {active && (
          <div className="fixed inset-0 z-[60] grid place-items-center p-4">
            <motion.div
              layoutId={`card-${active.key}-${id}`}
              ref={ref}
              className="flex max-h-[90vh] w-full max-w-[540px] flex-col overflow-hidden rounded-3xl border border-accent/30 bg-surface dark:border-accent/30"
            >
              <motion.div layoutId={`icon-${active.key}-${id}`}>
                <Badge item={active} big />
              </motion.div>
              <div className="flex items-start justify-between p-5">
                <div>
                  <motion.h3 layoutId={`title-${active.key}-${id}`} className="font-mono text-lg font-bold">
                    {active.title}
                  </motion.h3>
                  <motion.p layoutId={`sub-${active.key}-${id}`} className="text-sm text-neutral-600 dark:text-neutral-400">
                    {active.subtitle}
                  </motion.p>
                </div>
                <button
                  onClick={() => setActive(null)}
                  aria-label="Close"
                  className="rounded-full bg-neutral-100 p-1.5 hover:bg-neutral-200 dark:bg-white/10 dark:hover:bg-white/20"
                >
                  <IconX size={16} />
                </button>
              </div>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="overflow-auto px-5 pb-6">
                <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                  {active.details.map((d) => (
                    <div key={d.label} className="rounded-lg bg-neutral-100 px-3 py-2 dark:bg-white/5">
                      <dt className="text-xs text-neutral-500 dark:text-neutral-400">{d.label}</dt>
                      <dd className="break-words font-mono text-neutral-900 dark:text-neutral-100">{d.value}</dd>
                    </div>
                  ))}
                </dl>
                {portFor(active) && (
                  <div className="mt-4 rounded-xl border border-accent/30 bg-accent/10 p-3 text-sm">
                    <p className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-accent">
                      <IconAnchor size={14} /> At the port: {portFor(active)!.name}
                    </p>
                    <p className="mt-1 text-neutral-700 dark:text-neutral-300">{portFor(active)!.job}</p>
                  </div>
                )}
                {active.why && <p className="mt-4 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">{active.why}</p>}
              </motion.div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <FollowerPointerCard
        title={
          <span className="flex items-center gap-2">
            <IconAnchor size={14} /> Customs inspector
          </span>
        }
      >
      <ul className="flex w-full flex-col gap-1">
        {items.map((r) => (
          <motion.li
            layoutId={`card-${r.key}-${id}`}
            key={r.key}
            onClick={() => setActive(r)}
            className="flex cursor-pointer items-center justify-between gap-3 rounded-xl p-3 hover:bg-neutral-100 dark:hover:bg-white/5"
          >
            <div className="flex min-w-0 items-center gap-4">
              <motion.div layoutId={`icon-${r.key}-${id}`} className="shrink-0 overflow-hidden rounded-lg">
                <Badge item={r} />
              </motion.div>
              <div className="min-w-0">
                <motion.h3 layoutId={`title-${r.key}-${id}`} className="truncate font-mono font-medium">
                  {r.title}
                </motion.h3>
                <motion.p layoutId={`sub-${r.key}-${id}`} className="truncate text-sm text-neutral-600 dark:text-neutral-400">
                  {r.subtitle}
                </motion.p>
                {portFor(r) && <p className="truncate text-[11px] uppercase tracking-[0.12em] text-accent">Port role · {portFor(r)!.name}</p>}
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-neutral-100 px-4 py-1.5 text-xs font-semibold dark:bg-white/10">Details</span>
          </motion.li>
        ))}
      </ul>
      </FollowerPointerCard>
    </>
  );
}
