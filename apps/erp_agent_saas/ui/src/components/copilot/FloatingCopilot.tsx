import { useCallback, useEffect, useRef, useState } from "react";
import { CornerDownLeft, GripVertical, RotateCcw } from "lucide-react";
import { RobotAvatar } from "./RobotAvatar";
import {
  DRAG_THRESHOLD,
  EDGE_MARGIN,
  clearStoredPosition,
  clampToViewport,
  exceedsThreshold,
  fromFraction,
  loadStoredPosition,
  saveStoredPosition,
  toFraction,
} from "../../lib/floatingPosition";
import type { Point } from "../../lib/floatingPosition";

const WIDGET_W = 108; // pill width when showing the label
const WIDGET_H = 56;
const COMPACT_W = 56;

interface DragState {
  pointerId: number;
  startPointer: Point;
  startPos: Point;
  moved: boolean;
  pointerType: string;
}

/**
 * Floating Enterprise Copilot entry — draggable (Stage C).
 *
 * Behaviour contract
 *  • Pointer down + travel ≥ 4 px = drag. Travel below the threshold = click.
 *  • After a drag the widget snaps to the nearest edge and never leaves the viewport.
 *  • Position is stored as a *fraction* of the available travel range, so it
 *    survives resize and zoom instead of drifting off-screen.
 *  • A right-click / context menu on the widget offers "恢复默认位置".
 *  • Keyboard: ⌘J toggles Copilot; the widget is a normal focusable button and
 *    Enter/Space activate it. A visible Reset button appears on hover/focus.
 *  • Touch: Pointer Events cover mouse, touch and pen uniformly; the element sets
 *    `touch-action: none` so the browser does not hijack the gesture as a scroll.
 */
export function FloatingCopilot({
  open,
  onToggle,
  onResetNotice,
}: {
  /** Whether the Copilot panel is currently visible. */
  open: boolean;
  /** Toggle Copilot open/closed. Must NOT be called at the end of a drag. */
  onToggle: () => void;
  onResetNotice: () => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const drag = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const [pos, setPos] = useState<Point | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showLabel, setShowLabel] = useState(true);

  const viewport = () => ({
    width: window.innerWidth || 1280,
    height: window.innerHeight || 800,
  });

  // ------------------------------------------------------------ initialise --
  const placeFromStorage = useCallback(() => {
    const stored = loadStoredPosition();
    // Measure the real rendered size when possible; fall back to constants.
    const el = ref.current;
    const size = el && el.offsetWidth > 0 && el.offsetHeight > 0
      ? { w: el.offsetWidth, h: el.offsetHeight }
      : { w: WIDGET_W, h: WIDGET_H };
    const vp = viewport();
    if (stored) {
      setPos(fromFraction(stored, size, vp));
    } else {
      // default: bottom-right, lifted clear of the toast stack
      const initial = {
        x: vp.width - size.w - EDGE_MARGIN - 8,
        y: vp.height - size.h - 88,
      };
      setPos(clampToViewport(initial, size, vp));
    }
  }, []);

  // First paint uses constants, then re-measure the real widget and re-clamp so
  // the pill can never overflow the right edge with its real width.
  useEffect(() => {
    placeFromStorage();
    const raf = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el || el.offsetWidth === 0) return;
      const size = { w: el.offsetWidth, h: el.offsetHeight };
      setPos((p) => (p ? clampToViewport(p, size, viewport()) : p));
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // -------------------------------------------------- keep inside on resize --
  useEffect(() => {
    const onResize = () => {
      const size = { w: showLabel ? WIDGET_W : COMPACT_W, h: WIDGET_H };
      const vp = viewport();
      setPos((p) => {
        if (!p) return p;
        const clamped = clampToViewport(p, size, vp);
        saveStoredPosition(toFraction(clamped, size, vp));
        return clamped;
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [showLabel]);

  // ------------------------------------------------------------- dragging --
  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (!pos) return;
    drag.current = {
      pointerId: e.pointerId,
      startPointer: { x: e.clientX, y: e.clientY },
      startPos: { ...pos },
      moved: false,
      pointerType: e.pointerType,
    };
    // Pointer capture keeps move/up events on the button when the cursor leaves
    // it — essential for fast drags. Guarded because jsdom does not implement it.
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* not supported in this environment */
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const now = { x: e.clientX, y: e.clientY };
    if (!d.moved && exceedsThreshold(d.startPointer, now, DRAG_THRESHOLD)) {
      d.moved = true;
      setDragging(true);
    }
    if (!d.moved) return;
    const next = {
      x: d.startPos.x + (now.x - d.startPointer.x),
      y: d.startPos.y + (now.y - d.startPointer.y),
    };
    const size = { w: showLabel ? WIDGET_W : COMPACT_W, h: WIDGET_H };
    setPos(clampToViewport(next, size, viewport()));
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const wasMoved = d.moved;
    drag.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }

    if (!wasMoved) return; // a click — onClick handles it

    // UI 2.2: NO edge snapping. The widget rests exactly where the user released
    // it; the only adjustment is the viewport clamp already applied during the
    // move, so a legal in-viewport position is never repositioned.
    const size = { w: showLabel ? WIDGET_W : COMPACT_W, h: WIDGET_H };
    const vp = viewport();
    setPos((p) => {
      if (!p) return p;
      const finalPos = clampToViewport(p, size, vp);
      saveStoredPosition(toFraction(finalPos, size, vp));
      return finalPos;
    });
    // remember that the next synthetic click belongs to this drag
    suppressClick.current = true;
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
  };

  const onClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    // A real drag just ended: swallow the synthetic click the browser emits.
    if (suppressClick.current || dragging) {
      e.preventDefault();
      e.stopPropagation();
      suppressClick.current = false;
      return;
    }
    onToggle();
  };

  const resetPosition = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    clearStoredPosition();
    placeFromStorage();
    onResetNotice();
  };

  const style: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y, right: "auto", bottom: "auto" }
    : { right: EDGE_MARGIN + 8, top: `calc(100vh - ${WIDGET_H + 88}px)` };

  return (
    <div
      className={`fcp${dragging ? " fcp--dragging" : ""}${open ? " fcp--open" : ""}`}
      style={style}
      data-testid="floating-copilot"
      onMouseEnter={() => setShowLabel(true)}
      onMouseLeave={() => !dragging && setShowLabel(true)}
    >
      <button
        ref={ref}
        type="button"
        className="fcp__button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={onClick}
        onContextMenu={(e) => {
          e.preventDefault();
          resetPosition();
        }}
        aria-label={
          open
            ? "关闭 Enterprise Copilot（可拖动，右键恢复默认位置）"
            : "打开 Enterprise Copilot（可拖动，右键恢复默认位置）"
        }
        aria-pressed={open}
        aria-keyshortcuts="Meta+J Control+J"
        title={open ? "关闭 Copilot · 拖动可移动 · 右键恢复默认位置" : "打开 Copilot · 拖动可移动 · 右键恢复默认位置"}
        data-dragging={dragging ? "true" : "false"}
      >
        <span className="fcp__avatar">
          <RobotAvatar size={34} mood={open ? "happy" : "idle"} />
        </span>
        <span className="fcp__text">
          <span className="fcp__title">Copilot</span>
          <span className="fcp__hint">问我任何经营问题</span>
        </span>
        <span className="fcp__grip" aria-hidden="true">
          <GripVertical size={13} />
        </span>
      </button>

      <button
        className="fcp__reset"
        onClick={resetPosition}
        aria-label="恢复 Copilot 按钮默认位置"
        title="恢复默认位置"
        tabIndex={0}
      >
        <RotateCcw size={12} />
      </button>

      {dragging ? (
        <span className="fcp__tip" aria-hidden="true">
          <CornerDownLeft size={11} /> 松开后将吸附到最近的边缘
        </span>
      ) : null}
    </div>
  );
}





