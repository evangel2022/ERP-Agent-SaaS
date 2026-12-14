/**
 * ERP Agent SaaS — floating widget positioning (UI 2.1, stage C).
 *
 * Pure, side-effect-free geometry so the drag maths can be unit-tested without a
 * layout engine (jsdom reports zero-sized rects).
 *
 * Coordinates are expressed as the widget's TOP-LEFT corner in viewport space.
 */

export type Corner = "tl" | "tr" | "bl" | "br";

export interface Rect {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  w: number;
  h: number;
}

export interface StoredPosition {
  /** Fraction of the available travel range (0..1) on each axis. */
  fx: number;
  fy: number;
}

export const POSITION_KEY = "erp-agent-saas.copilot.widget";

/** Margin kept between the widget and the viewport edge. */
export const EDGE_MARGIN = 16;

/** Minimum pointer travel (px) before a press counts as a drag, not a click. */
export const DRAG_THRESHOLD = 4;

/**
 * Clamp the widget's top-left corner so the whole widget stays inside the
 * viewport, honouring EDGE_MARGIN. When the widget is larger than the viewport
 * on an axis, it is pinned to the margin.
 */
export function clampToViewport(
  pos: Point,
  widget: Size,
  viewport: Rect,
  margin: number = EDGE_MARGIN,
): Point {
  const maxX = Math.max(margin, viewport.width - widget.w - margin);
  const maxY = Math.max(margin, viewport.height - widget.h - margin);
  return {
    x: Math.min(Math.max(pos.x, margin), maxX),
    y: Math.min(Math.max(pos.y, margin), maxY),
  };
}

/**
 * Nearest edge snap.
 *
 * The widget snaps horizontally to the closest side and vertically to the
 * closest side, then is clamped into the viewport. This is what users expect
 * from a floating assistant: it parks against an edge but never leaves screen.
 */
export function snapToEdge(
  pos: Point,
  widget: Size,
  viewport: Rect,
  margin: number = EDGE_MARGIN,
): Point {
  const centreX = pos.x + widget.w / 2;
  const centreY = pos.y + widget.h / 2;
  const x = centreX < viewport.width / 2 ? margin : viewport.width - widget.w - margin;
  const y = centreY < viewport.height / 2 ? margin : viewport.height - widget.h - margin;
  return clampToViewport({ x, y }, widget, viewport, margin);
}

/** Convert an absolute position to a resolution-independent fraction pair. */
export function toFraction(
  pos: Point,
  widget: Size,
  viewport: Rect,
  margin: number = EDGE_MARGIN,
): StoredPosition {
  const rangeX = Math.max(1, viewport.width - widget.w - margin * 2);
  const rangeY = Math.max(1, viewport.height - widget.h - margin * 2);
  return {
    fx: clamp01((pos.x - margin) / rangeX),
    fy: clamp01((pos.y - margin) / rangeY),
  };
}

/**
 * Convert a stored fraction back to pixels for the *current* viewport.
 *
 * Because the fraction is relative, the widget keeps the same relative anchor
 * after a window resize or browser zoom instead of drifting off-screen.
 */
export function fromFraction(
  stored: StoredPosition,
  widget: Size,
  viewport: Rect,
  margin: number = EDGE_MARGIN,
): Point {
  const rangeX = Math.max(1, viewport.width - widget.w - margin * 2);
  const rangeY = Math.max(1, viewport.height - widget.h - margin * 2);
  return clampToViewport(
    { x: margin + clamp01(stored.fx) * rangeX, y: margin + clamp01(stored.fy) * rangeY },
    widget,
    viewport,
    margin,
  );
}

export function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** Did the pointer travel far enough to be a drag rather than a click? */
export function exceedsThreshold(from: Point, to: Point, threshold: number = DRAG_THRESHOLD): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return Math.hypot(dx, dy) >= threshold;
}

// ---------------------------------------------------------------- storage ---

export function loadStoredPosition(): StoredPosition | null {
  try {
    const raw = localStorage.getItem(POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPosition>;
    if (typeof parsed.fx !== "number" || typeof parsed.fy !== "number") return null;
    return { fx: clamp01(parsed.fx), fy: clamp01(parsed.fy) };
  } catch {
    return null;
  }
}

export function saveStoredPosition(p: StoredPosition): void {
  try {
    localStorage.setItem(POSITION_KEY, JSON.stringify({ fx: p.fx, fy: p.fy }));
  } catch {
    /* storage unavailable — widget simply forgets its position */
  }
}

export function clearStoredPosition(): void {
  try {
    localStorage.removeItem(POSITION_KEY);
  } catch {
    /* ignore */
  }
}
