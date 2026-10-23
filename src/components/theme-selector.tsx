"use client";

import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const themeLabels = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色",
};

export function ThemeSelector() {
  const { theme, setTheme } = useTheme();
  // Saved browser preferences are available only after hydration.
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const currentTheme =
    hydrated && (theme === "light" || theme === "dark") ? theme : "system";
  const nextTheme =
    currentTheme === "system" ? "light" : currentTheme === "light" ? "dark" : "system";
  const label = `当前主题：${themeLabels[currentTheme]}；切换为${themeLabels[nextTheme]}`;

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={!hydrated}
      onClick={() => setTheme(nextTheme)}
      className="inline-flex size-10 items-center justify-center rounded-md text-foreground transition-colors hover:bg-foreground/5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foreground/50 disabled:cursor-wait disabled:opacity-50"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {currentTheme === "system" ? (
          <>
            <rect x="3" y="4" width="18" height="13" rx="2" />
            <path d="M12 17v4M8 21h8" />
          </>
        ) : currentTheme === "light" ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" />
          </>
        ) : (
          <path d="M20.9 13.1A9 9 0 0 1 10.9 3.1a9 9 0 1 0 10 10Z" />
        )}
      </svg>
    </button>
  );
}
