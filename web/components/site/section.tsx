import { cn } from "@/lib/utils";

export function Section({
  id,
  eyebrow,
  title,
  subtitle,
  children,
  className,
  wide = false,
}: {
  id?: string;
  eyebrow?: string;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  wide?: boolean;
}) {
  return (
    <section id={id} className={cn("mx-auto px-6 py-20 md:px-10 md:py-28", wide ? "max-w-7xl" : "max-w-5xl", className)}>
      {(title || subtitle) && (
        <div className="mb-12 grid gap-6 border-t border-neutral-900/10 pt-6 md:grid-cols-[1fr_1.1fr] md:gap-16 dark:border-white/10">
          <div>
            {eyebrow && <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.2em] text-accent">{eyebrow}</p>}
            {title && <h2 className="text-3xl font-semibold tracking-[-0.025em] md:text-[2.6rem] md:leading-[1.08]">{title}</h2>}
          </div>
          {subtitle && <p className="self-end text-base leading-relaxed text-neutral-600 md:text-lg dark:text-neutral-400">{subtitle}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Page banner: a dark operations band used at the top of every inner page. */
export function PageHeader({ eyebrow, title, intro }: { eyebrow: string; title: React.ReactNode; intro: React.ReactNode }) {
  return (
    <div className="dark relative isolate overflow-hidden bg-[#050b15] text-white">
      <div
        className="absolute inset-0 -z-10 opacity-[0.35]"
        style={{
          backgroundImage:
            "linear-gradient(rgb(255 255 255 / 0.06) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255 / 0.06) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          maskImage: "radial-gradient(ellipse at 70% 0%, black 20%, transparent 70%)",
        }}
      />
      <div className="absolute -right-40 -top-40 -z-10 h-[520px] w-[520px] rounded-full bg-amber-400/10 blur-3xl" />
      <div className="absolute -bottom-40 left-10 -z-10 h-[360px] w-[360px] rounded-full bg-cyan-400/10 blur-3xl" />
      <div className="mx-auto max-w-7xl px-6 pb-16 pt-20 md:px-10 md:pb-20 md:pt-28">
        <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-neutral-400">
          HarbourGate <span className="mx-2 text-neutral-600">/</span>
          <span className="text-amber-300">{eyebrow}</span>
        </p>
        <h1 className="mt-5 max-w-4xl text-4xl font-semibold tracking-[-0.035em] md:text-6xl md:leading-[1.03]">{title}</h1>
        <p className="mt-6 max-w-2xl text-base leading-relaxed text-neutral-300 md:text-lg">{intro}</p>
      </div>
      <div className="h-px w-full bg-gradient-to-r from-transparent via-amber-300/40 to-transparent" />
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-neutral-900/10 bg-surface p-5 shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:border-white/10 dark:shadow-none",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function StatusPill({ status }: { status: "PASS" | "FAIL" | "PENDING" | "SAMPLE" }) {
  const styles = {
    PASS: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
    FAIL: "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",
    PENDING: "bg-neutral-100 text-neutral-600 dark:bg-white/10 dark:text-neutral-300",
    SAMPLE: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  } as const;
  return (
    <span className={cn("inline-flex rounded-md px-2 py-0.5 font-mono text-xs font-semibold", styles[status])}>
      {status}
    </span>
  );
}
