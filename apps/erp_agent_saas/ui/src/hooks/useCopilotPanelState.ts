import { useCallback, useRef, useState } from "react";
import type { ProposedAction } from "../lib/copilot";

/**
 * Copilot panel UI state that MUST survive the panel being closed (UI 2.2, stage D).
 *
 * Why this lives here and not inside `CopilotPanel`:
 *   the panel is hidden (not unmounted) when closed, but its *scroll position* and
 *   any future panel-level state should still be owned by a container that is
 *   never destroyed. Keeping the draft and reviewed actions at this level means
 *   they survive even if the panel is ever changed to unmount-on-close, and it
 *   makes the lifetime explicit rather than incidental.
 *
 * The conversation itself (sessions + messages) lives in App alongside the agent
 * runs, for the same reason: closing a panel must never touch task state.
 */
export interface CopilotPanelState {
  /** Unsent composer text — restored when the panel reopens. */
  draft: string;
  setDraft: (v: string) => void;
  /** Ids of proposed actions the user already confirmed (demo only). */
  reviewed: Set<string>;
  markReviewed: (id: string) => void;
  /** Last scroll offset of the message list, captured on hide. */
  scrollTop: number;
  setScrollTop: (v: number) => void;
  /** History drawer visibility. */
  showHistory: boolean;
  setShowHistory: (v: boolean) => void;
  /** The action currently being confirmed. */
  reviewTarget: ProposedAction | null;
  setReviewTarget: (a: ProposedAction | null) => void;
  /** Reset everything the *user* would expect a "new conversation" to clear. */
  reset: () => void;
}

export function useCopilotPanelState(): CopilotPanelState {
  const [draft, setDraft] = useState("");
  const [reviewed, setReviewed] = useState<Set<string>>(new Set());
  const [scrollTop, setScrollTop] = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<ProposedAction | null>(null);
  const reviewedRef = useRef(reviewed);
  reviewedRef.current = reviewed;

  const markReviewed = useCallback((id: string) => {
    setReviewed((prev) => new Set(prev).add(id));
  }, []);

  const reset = useCallback(() => {
    setReviewed(new Set());
    setScrollTop(0);
    setShowHistory(false);
    setReviewTarget(null);
  }, []);

  return {
    draft,
    setDraft,
    reviewed,
    markReviewed,
    scrollTop,
    setScrollTop,
    showHistory,
    setShowHistory,
    reviewTarget,
    setReviewTarget,
    reset,
  };
}
