/**
 * ERP Agent SaaS — Design tokens (macOS-inspired)
 *
 * R2 requirement: a coherent, premium, macOS-inspired design system with
 * light and dark themes. This is ORIGINAL artwork/design — no Apple assets,
 * no SF Pro, no SF Symbols. Typeface is Inter; icons are Lucide.
 *
 * Token names are semantic so components never hard-code a colour.
 */

export type ThemeMode = "light" | "dark" | "auto";

export const tokens = {
  /** 4-pt spacing scale */
  space: {
    0: "0",
    1: "4px",
    2: "8px",
    3: "12px",
    4: "16px",
    5: "20px",
    6: "24px",
    8: "32px",
    10: "40px",
    12: "48px",
    16: "64px",
  },
  /** Rounded geometry — the signature of the macOS look */
  radius: {
    sm: "6px",
    md: "10px",
    lg: "14px",
    xl: "20px",
    pill: "999px",
  },
  /** Restrained elevation */
  shadow: {
    card: "0 1px 2px rgba(0,0,0,0.04), 0 8px 24px rgba(0,0,0,0.06)",
    window: "0 24px 64px rgba(0,0,0,0.18), 0 1px 0 rgba(255,255,255,0.6) inset",
    popover: "0 8px 32px rgba(0,0,0,0.16)",
  },
  type: {
    family:
      'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    mono: 'ui-monospace, "SF Mono", "Cascadia Code", Menlo, Consolas, monospace',
    size: {
      caption: "11px",
      small: "12px",
      body: "13px",
      base: "14px",
      title: "17px",
      heading: "22px",
      display: "28px",
    },
    weight: { regular: 400, medium: 500, semibold: 600, bold: 700 },
  },
  motion: {
    fast: "120ms cubic-bezier(0.4, 0, 0.2, 1)",
    base: "200ms cubic-bezier(0.4, 0, 0.2, 1)",
    slow: "320ms cubic-bezier(0.32, 0.72, 0, 1)",
  },
} as const;

/** Semantic colour contract implemented by CSS variables in theme.css */
export interface ThemeColors {
  bg: string;
  bgElevated: string;
  bgSunken: string;
  sidebar: string;
  sidebarBorder: string;
  surface: string;
  surfaceHover: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  accent: string;
  accentHover: string;
  accentSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  info: string;
  infoSoft: string;
}
