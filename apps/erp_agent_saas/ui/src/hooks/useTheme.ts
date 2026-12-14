import { useCallback, useEffect, useState } from "react";
import { loadThemePreference, saveThemePreference } from "../lib/theme";
import type { ThemePreference } from "../lib/theme";

/**
 * Theme controller.
 *
 * `auto` follows the OS preference via prefers-color-scheme; the resolved value
 * is written to <html data-theme>. The *preference* is persisted in localStorage
 * so it survives reloads (task book §D.3).
 */
export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() =>
    loadThemePreference(),
  );
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false,
  );

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const resolved: "light" | "dark" =
    preference === "auto" ? (systemDark ? "dark" : "light") : preference;

  useEffect(() => {
    const root = document.documentElement;
    if (root.getAttribute("data-theme") === resolved) return;
    // enable the short transition only for a user-initiated change
    root.classList.add("theme-switching");
    root.setAttribute("data-theme", resolved);
    const t = window.setTimeout(
      () => root.classList.remove("theme-switching"),
      220,
    );
    return () => window.clearTimeout(t);
  }, [resolved]);

  const setTheme = useCallback((next: ThemePreference) => {
    setPreference(next);
    saveThemePreference(next);
  }, []);

  return { preference, resolved, setTheme };
}

