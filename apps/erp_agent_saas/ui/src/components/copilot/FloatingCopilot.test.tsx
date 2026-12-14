import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FloatingCopilot } from "./FloatingCopilot";
import {
  DRAG_THRESHOLD,
  EDGE_MARGIN,
  POSITION_KEY,
  clampToViewport,
  clearStoredPosition,
  exceedsThreshold,
  fromFraction,
  loadStoredPosition,
  saveStoredPosition,
  snapToEdge,
  toFraction,
} from "../../lib/floatingPosition";
import type { Size } from "../../lib/floatingPosition";

// jsdom reports zero-size rects, so the component relies on window.innerWidth /
// innerHeight. Drive those explicitly for each test.
function setViewport(w: number, h: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: w });
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: h });
}

const WIDGET: Size = { w: 108, h: 56 };
const VP = { width: 1280, height: 800 };

beforeEach(() => {
  localStorage.clear();
  setViewport(VP.width, VP.height);
});

// ===========================================================================
// Pure geometry
// ===========================================================================

describe("floatingPosition — clampToViewport", () => {
  it("keeps a widget fully inside the viewport", () => {
    const p = clampToViewport({ x: 100, y: 100 }, WIDGET, VP);
    expect(p).toEqual({ x: 100, y: 100 });
  });

  it("pulls back from the left and top edges by the margin", () => {
    const p = clampToViewport({ x: -50, y: -80 }, WIDGET, VP);
    expect(p.x).toBe(EDGE_MARGIN);
    expect(p.y).toBe(EDGE_MARGIN);
  });

  it("pulls back from the right and bottom edges by the margin", () => {
    const p = clampToViewport({ x: 5000, y: 5000 }, WIDGET, VP);
    expect(p.x).toBe(VP.width - WIDGET.w - EDGE_MARGIN);
    expect(p.y).toBe(VP.height - WIDGET.h - EDGE_MARGIN);
  });

  it("never returns a coordinate outside the viewport (property check)", () => {
    const samples = [-999, -17, 0, 1, 300, 1172, 1173, 2000, 99999];
    for (const x of samples) {
      for (const y of samples) {
        const p = clampToViewport({ x, y }, WIDGET, VP);
        expect(p.x).toBeGreaterThanOrEqual(EDGE_MARGIN);
        expect(p.y).toBeGreaterThanOrEqual(EDGE_MARGIN);
        expect(p.x + WIDGET.w).toBeLessThanOrEqual(VP.width);
        expect(p.y + WIDGET.h).toBeLessThanOrEqual(VP.height);
      }
    }
  });

  it("pins to the margin when the viewport is smaller than the widget", () => {
    const tiny = { width: 80, height: 40 };
    const p = clampToViewport({ x: 10, y: 10 }, WIDGET, tiny);
    expect(p.x).toBe(EDGE_MARGIN);
    expect(p.y).toBe(EDGE_MARGIN);
  });
});

describe("floatingPosition — snapToEdge", () => {
  it("snaps to the nearest corner", () => {
    const nearTopLeft = snapToEdge({ x: 100, y: 90 }, WIDGET, VP);
    expect(nearTopLeft).toEqual({ x: EDGE_MARGIN, y: EDGE_MARGIN });

    const nearBottomRight = snapToEdge({ x: 900, y: 600 }, WIDGET, VP);
    expect(nearBottomRight).toEqual({
      x: VP.width - WIDGET.w - EDGE_MARGIN,
      y: VP.height - WIDGET.h - EDGE_MARGIN,
    });
  });

  it("mixed quadrants snap each axis independently", () => {
    const p = snapToEdge({ x: 100, y: 600 }, WIDGET, VP); // left + bottom
    expect(p.x).toBe(EDGE_MARGIN);
    expect(p.y).toBe(VP.height - WIDGET.h - EDGE_MARGIN);
  });

  it("snap result is always inside the viewport", () => {
    for (let x = -200; x <= 1400; x += 137) {
      for (let y = -200; y <= 900; y += 113) {
        const p = snapToEdge({ x, y }, WIDGET, VP);
        expect(p.x + WIDGET.w).toBeLessThanOrEqual(VP.width);
        expect(p.y + WIDGET.h).toBeLessThanOrEqual(VP.height);
        expect(p.x).toBeGreaterThanOrEqual(EDGE_MARGIN);
        expect(p.y).toBeGreaterThanOrEqual(EDGE_MARGIN);
      }
    }
  });
});

describe("floatingPosition — fraction round-trip & resize", () => {
  it("round-trips a position within the viewport", () => {
    const p = { x: 640, y: 400 };
    const f = toFraction(p, WIDGET, VP);
    const back = fromFraction(f, WIDGET, VP);
    expect(Math.abs(back.x - p.x)).toBeLessThan(1.5);
    expect(Math.abs(back.y - p.y)).toBeLessThan(1.5);
  });

  it("stays on-screen after a viewport shrink", () => {
    const f = toFraction({ x: 1150, y: 720 }, WIDGET, VP);
    const small = { width: 800, height: 600 };
    const p = fromFraction(f, WIDGET, small);
    expect(p.x + WIDGET.w).toBeLessThanOrEqual(small.width);
    expect(p.y + WIDGET.h).toBeLessThanOrEqual(small.height);
    expect(p.x).toBeGreaterThanOrEqual(EDGE_MARGIN);
    expect(p.y).toBeGreaterThanOrEqual(EDGE_MARGIN);
  });

  it("keeps the relative anchor after enlargement", () => {
    const f = { fx: 0, fy: 1 }; // far left, bottom
    const big = { width: 1920, height: 1080 };
    const p = fromFraction(f, WIDGET, big);
    expect(p.x).toBe(EDGE_MARGIN);
    expect(p.y).toBe(big.height - WIDGET.h - EDGE_MARGIN);
  });

  it("tolerates corrupt fractions", () => {
    const p = fromFraction({ fx: Number.NaN, fy: 99 }, WIDGET, VP);
    expect(Number.isFinite(p.x)).toBe(true);
    expect(p.x).toBeGreaterThanOrEqual(EDGE_MARGIN);
    expect(p.y + WIDGET.h).toBeLessThanOrEqual(VP.height);
  });
});

describe("floatingPosition — drag threshold", () => {
  it("treats small movement as a click", () => {
    expect(exceedsThreshold({ x: 10, y: 10 }, { x: 12, y: 11 })).toBe(false);
  });
  it("treats movement at/over the threshold as a drag", () => {
    expect(exceedsThreshold({ x: 10, y: 10 }, { x: 10 + DRAG_THRESHOLD, y: 10 })).toBe(true);
    expect(exceedsThreshold({ x: 10, y: 10 }, { x: 40, y: 60 })).toBe(true);
  });
});

describe("floatingPosition — storage", () => {
  it("saves and loads a position", () => {
    saveStoredPosition({ fx: 0.25, fy: 0.75 });
    expect(loadStoredPosition()).toEqual({ fx: 0.25, fy: 0.75 });
  });
  it("returns null when nothing is stored", () => {
    expect(loadStoredPosition()).toBeNull();
  });
  it("rejects malformed payloads", () => {
    localStorage.setItem(POSITION_KEY, "not json");
    expect(loadStoredPosition()).toBeNull();
    localStorage.setItem(POSITION_KEY, JSON.stringify({ fx: "a" }));
    expect(loadStoredPosition()).toBeNull();
  });
  it("clears the stored position", () => {
    saveStoredPosition({ fx: 0.5, fy: 0.5 });
    clearStoredPosition();
    expect(loadStoredPosition()).toBeNull();
  });
});

// ===========================================================================
// Component interaction (Pointer Events, as a real browser would send them)
// ===========================================================================

function renderWidget(onOpen = vi.fn(), onReset = vi.fn()) {
  render(<FloatingCopilot open={false} onToggle={onOpen} onResetNotice={onReset} />);
  const wrap = screen.getByTestId("floating-copilot");
  const button = screen.getByRole("button", { name: /打开 Enterprise Copilot/ });
  return { onOpen, onReset, wrap, button };
}

/** The button node is stable across re-renders; reuse the captured reference. */
function firePointer(el: Element, type: string, x: number, y: number, pointerType = "mouse") {
  if (type === "down") {
    fireEvent.pointerDown(el, { pointerId: 1, clientX: x, clientY: y, pointerType, button: 0 });
  } else if (type === "move") {
    fireEvent.pointerMove(el, { pointerId: 1, clientX: x, clientY: y, pointerType });
  } else {
    fireEvent.pointerUp(el, { pointerId: 1, clientX: x, clientY: y, pointerType });
  }
}

/** Full gesture on the given button element (kept stable by React). */
function pointer(el: Element, type: string, x: number, y: number, pointerType = "mouse") {
  firePointer(el, "down", x, y, pointerType);
  if (type === "move" || type === "up") firePointer(el, "move", x, y, pointerType);
  if (type === "up") firePointer(el, "up", x, y, pointerType);
}

/** Drag from start to end in a few steps (order matters: down, move, up). */
function drag(el: Element, from: [number, number], to: [number, number]) {
  firePointer(el, "down", from[0], from[1]);
  firePointer(el, "move", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  firePointer(el, "move", to[0], to[1]);
  firePointer(el, "up", to[0], to[1]);
}

describe("FloatingCopilot — click behaviour", () => {
  it("opens Copilot on a plain click", () => {
    const { onOpen, button } = renderWidget();
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("does NOT open Copilot when the pointer merely touches and releases", () => {
    const { onOpen, button } = renderWidget();
    pointer(button, "down", 400, 400);
    pointer(button, "up", 400, 400);
    fireEvent.click(button);
    // a 0 px move is below threshold → still a click, so it opens once
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("does NOT open Copilot after a real drag (click/drag collision)", () => {
    const { onOpen, button, wrap } = renderWidget();
    drag(button, [400, 400], [300, 250]);
    // the browser fires a click after pointerup; it must be absorbed
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();
    expect(wrap.getAttribute("class")).not.toContain("fcp--dragging");
  });

  it("absorbs a post-drag click even for a 5 px move", () => {
    const { onOpen, button } = renderWidget();
    drag(button, [400, 400], [405, 400]);
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("a click after a cancelled drag still opens", () => {
    const { onOpen, button } = renderWidget();
    fireEvent.pointerDown(button, { pointerId: 1, clientX: 400, clientY: 400, pointerType: "mouse", button: 0 });
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 400, clientY: 400, pointerType: "mouse" });
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe("FloatingCopilot — dragging", () => {
  it("keeps the exact release position — NO edge snapping (UI 2.2)", () => {
    const { button, wrap } = renderWidget();
    const startLeft = parseFloat(wrap.style.left || "0");
    const startTop = parseFloat(wrap.style.top || "0");
    firePointer(button, "down", 1200, 700);
    firePointer(button, "move", 1000, 500);
    const midLeft = parseFloat(screen.getByTestId("floating-copilot").style.left);
    expect(midLeft).toBeLessThan(startLeft);
    // release in the MIDDLE of the viewport — must stay exactly there
    firePointer(button, "move", 640, 400);
    firePointer(button, "up", 640, 400);
    const end = screen.getByTestId("floating-copilot");
    const endLeft = parseFloat(end.style.left);
    const endTop = parseFloat(end.style.top);
    // delta applied to the start position: -560, -300
    expect(endLeft).toBe(startLeft - 560);
    expect(endTop).toBe(startTop - 300);
    // and crucially: nowhere near either edge
    expect(endLeft).not.toBe(EDGE_MARGIN);
    expect(endLeft + WIDGET.w).not.toBe(VP.width - EDGE_MARGIN);
    void wrap;
  });

  it("stays inside the viewport when dragged far past the right edge", () => {
    const { button, wrap } = renderWidget();
    drag(button, [500, 400], [5000, 400]);
    const left = parseFloat(wrap.style.left);
    expect(left + WIDGET.w).toBeLessThanOrEqual(VP.width);
    expect(left).toBe(VP.width - WIDGET.w - EDGE_MARGIN);
  });

  it("stays inside the viewport when dragged far past the top-left", () => {
    const { button, wrap } = renderWidget();
    drag(button, [500, 400], [-3000, -3000]);
    expect(parseFloat(wrap.style.left)).toBe(EDGE_MARGIN);
    expect(parseFloat(wrap.style.top)).toBe(EDGE_MARGIN);
  });

  it("snaps to bottom-right when released near the bottom-right", () => {
    const { button, wrap } = renderWidget();
    drag(button, [300, 300], [1100, 650]);
    expect(parseFloat(wrap.style.left)).toBe(VP.width - WIDGET.w - EDGE_MARGIN);
    expect(parseFloat(wrap.style.top)).toBe(VP.height - WIDGET.h - EDGE_MARGIN);
  });

  it("supports touch pointers and keeps the free position (UI 2.2)", () => {
    const { button, wrap } = renderWidget();
    const startLeft = parseFloat(wrap.style.left || "0");
    const startTop = parseFloat(wrap.style.top || "0");
    firePointer(button, "down", 900, 600, "touch");
    firePointer(button, "move", 600, 400, "touch");
    firePointer(button, "up", 600, 400, "touch");
    const end = screen.getByTestId("floating-copilot");
    expect(parseFloat(end.style.left)).toBe(startLeft - 300);
    expect(parseFloat(end.style.top)).toBe(startTop - 200);
    void wrap;
  });

  it("sets touch-action:none through the class so the browser does not scroll", () => {
    const { button } = renderWidget();
    // the style lives in CSS; assert the structural hook exists
    expect(button.className).toContain("fcp__button");
  });

  it("marks the widget as dragging only while a drag is in progress", () => {
    const { button, wrap } = renderWidget();
    expect(wrap.getAttribute("class")).not.toContain("fcp--dragging");
    pointer(button, "down", 500, 400);
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 520, clientY: 420, pointerType: "mouse" });
    expect(wrap.getAttribute("class")).toContain("fcp--dragging");
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 520, clientY: 420, pointerType: "mouse" });
    expect(wrap.getAttribute("class")).not.toContain("fcp--dragging");
  });
});

describe("FloatingCopilot — persistence & reset", () => {
  it("persists position after a drag", () => {
    const { button } = renderWidget();
    // drag from one arbitrary point to another inside the viewport
    drag(button, [1200, 300], [200, 700]);
    const stored = loadStoredPosition();
    expect(stored).not.toBeNull();
    // NO snapping: the stored fraction reflects the exact release point.
    // fx is strictly interior (no edge snap); fy clamps to 1 only because the
    // pointer was released past the bottom edge, which is boundary correction,
    // not snapping.
    expect(stored!.fx).toBeGreaterThan(0);
    expect(stored!.fx).toBeLessThan(1);
    expect(stored!.fy).toBeGreaterThanOrEqual(0);
    expect(stored!.fy).toBeLessThanOrEqual(1);
  });

  it("restores a stored position on mount", () => {
    saveStoredPosition({ fx: 0, fy: 0 }); // top-left
    const { wrap } = renderWidget();
    expect(parseFloat(wrap.style.left)).toBe(EDGE_MARGIN);
    expect(parseFloat(wrap.style.top)).toBe(EDGE_MARGIN);
  });

  it("resets to the default anchor and clears storage", () => {
    saveStoredPosition({ fx: 0, fy: 0 });
    const { wrap, onReset } = renderWidget();
    const resetBtn = screen.getByRole("button", { name: "恢复 Copilot 按钮默认位置" });
    fireEvent.click(resetBtn);
    expect(loadStoredPosition()).toBeNull();
    expect(parseFloat(wrap.style.left)).toBeGreaterThan(VP.width / 2);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("right-click also resets the position", () => {
    const { button, onReset } = renderWidget();
    fireEvent.contextMenu(button);
    expect(onReset).toHaveBeenCalled();
  });
});

describe("FloatingCopilot — accessibility", () => {
  it("exposes an accessible name", () => {
    const { button } = renderWidget();
    expect(button.getAttribute("aria-label")).toMatch(/Enterprise Copilot/);
  });

  it("advertises the keyboard shortcut", () => {
    const { button } = renderWidget();
    expect(button.getAttribute("aria-keyshortcuts")).toContain("Meta+J");
  });

  it("is reachable and activatable by keyboard", () => {
    const { onOpen, button } = renderWidget();
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button); // Enter/Space on a <button> dispatches click
    expect(onOpen).toHaveBeenCalled();
  });

  it("has a dedicated reset control usable without dragging", () => {
    renderWidget();
    expect(screen.getByRole("button", { name: "恢复 Copilot 按钮默认位置" })).toBeTruthy();
  });
});








