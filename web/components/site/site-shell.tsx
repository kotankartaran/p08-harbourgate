"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconAnchor, IconRadar2, IconContainer, IconFileSearch, IconUsersGroup, IconBuildingLighthouse, IconActivityHeartbeat, IconMapPin } from "@tabler/icons-react";
import { LiveTicker } from "@/components/site/live-ticker";
import { FloatingDock } from "@/components/ui/floating-dock";
import { ThemeToggle } from "@/components/site/theme-toggle";
import { NAV, PROJECT, REGION } from "@/lib/project";
import { cn } from "@/lib/utils";

const ICONS: Record<string, React.ReactNode> = {
  "/": <IconAnchor className="h-full w-full text-neutral-600 dark:text-neutral-300" />,
  "/console": <IconRadar2 className="h-full w-full text-neutral-600 dark:text-neutral-300" />,
  "/live": <IconActivityHeartbeat className="h-full w-full text-neutral-600 dark:text-neutral-300" />,
  "/india": <IconMapPin className="h-full w-full text-neutral-600 dark:text-neutral-300" />,
  "/config": <IconContainer className="h-full w-full text-neutral-600 dark:text-neutral-300" />,
  "/evidence": <IconFileSearch className="h-full w-full text-neutral-600 dark:text-neutral-300" />,
  "/team": <IconUsersGroup className="h-full w-full text-neutral-600 dark:text-neutral-300" />,
};

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname === `${href}.html` || pathname.startsWith(`${href}/`);
}

export function SiteShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-neutral-900/10 bg-page/80 backdrop-blur-xl dark:border-white/10">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-6 md:px-10">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-neutral-900 text-white dark:bg-white dark:text-neutral-950">
              <IconBuildingLighthouse size={16} stroke={1.75} />
            </span>
            <span className="text-[15px] font-semibold tracking-tight">{PROJECT.brand}</span>
            <span className="hidden whitespace-nowrap rounded border border-neutral-900/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-neutral-500 md:inline dark:border-white/15">
              {PROJECT.code}
            </span>
          </Link>
          <nav className="ml-auto hidden h-full items-center gap-6 xl:flex" aria-label="Main">
            {NAV.map((n) => {
              const active = isActive(pathname, n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={cn(
                    "relative flex h-full items-center whitespace-nowrap text-sm transition",
                    active ? "text-neutral-950 dark:text-white" : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white",
                  )}
                >
                  {n.title}
                  {active && <span className="absolute inset-x-0 -bottom-px h-0.5 bg-accent" />}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-3 xl:ml-0">
            <Link
              href="/console"
              className="hidden shrink-0 rounded-md bg-neutral-900 px-3.5 py-1.5 text-sm font-medium text-white transition hover:bg-neutral-700 sm:inline-flex dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
            >
              Run inspection
            </Link>
            <ThemeToggle />
          </div>
        </div>
        <LiveTicker />
      </header>

      <main className="flex-1 pb-24 xl:pb-0">{children}</main>

      <footer className="border-t border-neutral-900/10 dark:border-white/10">
        <div className="mx-auto grid max-w-7xl gap-10 px-6 py-14 md:grid-cols-[1.4fr_1fr_1fr] md:px-10">
          <div>
            <p className="flex items-center gap-2 font-semibold">
              <IconBuildingLighthouse size={18} className="text-accent" /> {PROJECT.brand}
            </p>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
              {PROJECT.title} for a container port. {PROJECT.code}: {PROJECT.subtitle}.
            </p>
            <p className="mt-4 text-xs text-neutral-500">{PROJECT.port} is fictional. The AWS network behind this site is real.</p>
          </div>
          <div className="text-sm">
            <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.18em] text-neutral-500">Navigate</p>
            <ul className="space-y-2">
              {NAV.map((n) => (
                <li key={n.href}>
                  <Link href={n.href} className="text-neutral-700 hover:text-accent dark:text-neutral-300">
                    {n.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="text-sm">
            <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.18em] text-neutral-500">Deployment</p>
            <dl className="space-y-2 text-neutral-700 dark:text-neutral-300">
              <div className="flex justify-between gap-4"><dt className="text-neutral-500">Region</dt><dd className="font-mono">{REGION.code}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-neutral-500">Location</dt><dd>{REGION.name}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-neutral-500">Services</dt><dd>VPC · EC2 · IAM · S3</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-neutral-500">Industry</dt><dd>{PROJECT.industry}</dd></div>
            </dl>
          </div>
        </div>
        <div className="border-t border-neutral-900/10 px-6 py-5 text-center text-xs text-neutral-500 dark:border-white/10">{PROJECT.college}</div>
      </footer>

      <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center xl:hidden">
        <FloatingDock
          items={NAV.map((n) => ({ title: n.title, href: n.href, icon: ICONS[n.href] }))}
          mobileClassName="fixed bottom-4 right-4"
        />
      </div>
    </div>
  );
}
