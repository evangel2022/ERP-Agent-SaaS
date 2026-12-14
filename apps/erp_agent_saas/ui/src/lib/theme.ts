/**
 * ERP Agent SaaS — theme preference persistence (UI 2.0).
 * Kept separate from any data-access module: this is the only piece of the
 * UI 1.0 api layer that UI 2.0 still uses.
 */

export type ThemePreference = "light" | "dark" | "auto";

export const THEME_KEY = "erp-agent-saas.theme";

export function loadThemePreference(): ThemePreference {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch {
    /* storage unavailable */
  }
  return "auto";
}

export function saveThemePreference(pref: ThemePreference): void {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* ignore */
  }
}
