/**
 * ERP Agent SaaS — Copilot avatar (UI 2.1, stage B).
 *
 * A friendly, front-facing robot head. Original geometry, pure SVG, no external
 * assets, no Apple SF Symbols. Designed to read clearly at 24–72 px and to hold
 * contrast on both light and dark surfaces:
 *
 *   • the face plate is a light neutral (#f8fafc) so it never disappears on a
 *     dark background
 *   • the shell is a blue gradient (--accent family) so it never disappears on a
 *     light background
 *   • eyes are the accent colour on the light face → strong local contrast
 *   • a soft cyan highlight adds warmth without decoration clutter
 *
 * Accessibility: rendered with role="img" and a title; the parent button carries
 * the accessible name, so this is aria-hidden by default.
 */

export type RobotMood = "idle" | "happy" | "thinking";

export function RobotAvatar({
  size = 30,
  mood = "idle",
  className,
  label,
}: {
  size?: number;
  mood?: RobotMood;
  className?: string;
  /** When provided the SVG becomes a labelled image; otherwise it is decorative. */
  label?: string;
}) {
  const decorative = !label;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={className}
      role={decorative ? "presentation" : "img"}
      aria-hidden={decorative || undefined}
      aria-label={label}
      focusable="false"
    >
      <defs>
        <linearGradient id="easa-bot-shell" x1="8" y1="6" x2="40" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="0.52" stopColor="#0a84ff" />
          <stop offset="1" stopColor="#0060d1" />
        </linearGradient>
        <linearGradient id="easa-bot-face" x1="12" y1="14" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#e8f4ff" />
        </linearGradient>
        <radialGradient id="easa-bot-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#22d3ee" stopOpacity="0.55" />
          <stop offset="1" stopColor="#22d3ee" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* antenna ------------------------------------------------------- */}
      <line x1="24" y1="7.5" x2="24" y2="3.8" stroke="#22d3ee" strokeWidth="1.9" strokeLinecap="round" />
      <circle cx="24" cy="3.4" r="2.5" fill="#22d3ee" />
      <circle cx="24" cy="3.4" r="4.6" fill="url(#easa-bot-glow)" />

      {/* side ears ----------------------------------------------------- */}
      <rect x="1.6" y="20" width="5" height="9" rx="2.5" fill="url(#easa-bot-shell)" />
      <rect x="41.4" y="20" width="5" height="9" rx="2.5" fill="url(#easa-bot-shell)" />

      {/* head shell ---------------------------------------------------- */}
      <rect x="6" y="8.6" width="36" height="32" rx="11" fill="url(#easa-bot-shell)" />
      {/* inner light rim for depth */}
      <rect x="6" y="8.6" width="36" height="32" rx="11" fill="none" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="1.1" />

      {/* face plate ---------------------------------------------------- */}
      <rect x="11" y="14.6" width="26" height="20" rx="7.5" fill="url(#easa-bot-face)" />

      {/* eyes ---------------------------------------------------------- */}
      {mood === "happy" ? (
        <>
          <path d="M15.4 22.6c1.5-2.6 5-2.6 6.5 0" stroke="#0a84ff" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          <path d="M26.1 22.6c1.5-2.6 5-2.6 6.5 0" stroke="#0a84ff" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        </>
      ) : (
        <>
          <rect x="15.4" y="19.4" width="6.5" height="7.6" rx="3.2" fill="#0a84ff" />
          <rect x="26.1" y="19.4" width="6.5" height="7.6" rx="3.2" fill="#0a84ff" />
          {/* catch-lights keep the eyes alive at small sizes */}
          <circle cx="17.4" cy="21.6" r="1.15" fill="#ffffff" fillOpacity="0.95" />
          <circle cx="28.1" cy="21.6" r="1.15" fill="#ffffff" fillOpacity="0.95" />
        </>
      )}

      {/* thinking: a small dot cluster instead of a mouth */}
      {mood === "thinking" ? (
        <>
          <circle cx="20" cy="29.6" r="1.35" fill="#0a84ff" fillOpacity="0.9" />
          <circle cx="24" cy="29.6" r="1.35" fill="#0a84ff" fillOpacity="0.65" />
          <circle cx="28" cy="29.6" r="1.35" fill="#0a84ff" fillOpacity="0.4" />
        </>
      ) : (
        /* gentle smile */
        <path
          d="M20.2 29.4c1.15 1.5 6.45 1.5 7.6 0"
          stroke="#0a84ff"
          strokeWidth="1.9"
          strokeLinecap="round"
          fill="none"
          strokeOpacity="0.85"
        />
      )}

      {/* chin vent ----------------------------------------------------- */}
      <rect x="20.5" y="36.4" width="7" height="1.5" rx="0.75" fill="#ffffff" fillOpacity="0.55" />
    </svg>
  );
}
