"use client";

import { IconAnchor } from "@tabler/icons-react";
import { FollowerPointerCard } from "@/components/ui/following-pointer";
import { PROJECT, TEAM } from "@/lib/project";

export function TeamCards() {
  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
      {TEAM.map((m, i) => (
        <FollowerPointerCard
          key={m.name}
          title={
            <span className="flex items-center gap-2">
              <IconAnchor size={14} /> {m.port}
            </span>
          }
        >
          <div className="group relative h-full overflow-hidden rounded-2xl border border-neutral-200 bg-surface transition duration-300 hover:-translate-y-1 hover:border-accent hover:shadow-xl hover:shadow-accent/15 dark:border-white/10">
            <div className="flex items-center justify-between bg-ink px-5 py-3 font-mono text-[11px] tracking-[0.2em] text-amber-300">
              <span>{PROJECT.brand.toUpperCase()} CREW PASS</span>
              <span>NO. {String(i + 1).padStart(3, "0")}</span>
            </div>
            <div className="flex gap-5 p-6">
              <div className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-accent to-sea text-2xl font-black text-white">
                {m.name
                  .split(" ")
                  .map((w) => w[0])
                  .join("")
                  .slice(0, 2)}
              </div>
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-accent">{m.port}</p>
                <h3 className="mt-1 text-xl font-bold">{m.name}</h3>
                <p className="text-xs text-neutral-500">{m.role}</p>
                <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400">{m.owns}</p>
              </div>
            </div>
            <div className="hazard h-1.5 w-full opacity-0 transition group-hover:opacity-70" />
          </div>
        </FollowerPointerCard>
      ))}
    </div>
  );
}
