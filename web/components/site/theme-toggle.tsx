"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { IconMoon, IconSun } from "@tabler/icons-react";

/** Light / dark switch. Renders a neutral placeholder until mounted to avoid a hydration mismatch. */
export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Light theme" : "Dark theme"}
      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-neutral-200 bg-white/80 text-neutral-700 backdrop-blur transition hover:bg-neutral-100 dark:border-white/15 dark:bg-black/60 dark:text-neutral-200 dark:hover:bg-white/10"
    >
      {mounted ? isDark ? <IconSun size={18} /> : <IconMoon size={18} /> : <span className="h-[18px] w-[18px]" />}
    </button>
  );
}
