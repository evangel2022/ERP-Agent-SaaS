import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Loader2, RefreshCw, Search, SearchX } from "lucide-react";
import { searchApi } from "../../lib/api";
import type { SearchResult } from "../../lib/api";
import { ApiError } from "../../lib/http";

/**
 * Global search dropdown backed by the real cross-module search API
 * (`GET /api/search?q=`). Designed to be embedded inside the command palette
 * (or any search popover):
 *
 *   <SearchResults query={q} onSelect={(pageId, result) => navigate(pageId)} />
 *
 *   • debounced (~200ms) server search, tenant- and role-scoped by the backend
 *   • grouped by result type (customer / supplier / product / sales_order /
 *     purchase_order / invoice / employee / work_order)
 *   • keyboard: ↑/↓ move the highlight, Enter selects, Escape closes
 *   • honest states: "无结果" when the API returns nothing, "搜索失败" + retry
 *     on error, "正在搜索…" while a request is in flight. Never fabricates rows.
 *
 * The input itself stays owned by the parent (command palette); this component
 * renders the result list and handles the keyboard on document level while
 * active, so it works even when focus stays inside the parent's input.
 */

export interface SearchResultsProps {
  /** Current query string (controlled by the parent input). */
  query: string;
  /** Called when a result is chosen (click or Enter) or "ask Copilot" fallback is used. */
  onSelect: (pageId: string, result: SearchResult) => void;
  /** Optional: pressing Escape. The parent usually closes the palette here. */
  onClose?: () => void;
  /** Optional: rendered after the results (e.g. "向 Copilot 询问「…」"). */
  footer?: React.ReactNode;
  /** Optional: shown before the first search / when query is empty. */
  hint?: React.ReactNode;
  /** Presentation mode: `panel` (default, for the palette) or `inline`. */
  variant?: "panel" | "inline";
  /** Debounce delay in ms (default 200). */
  debounceMs?: number;
  /** Max results to request (default 20, server max 50). */
  limit?: number;
}

const TYPE_LABEL: Record<string, string> = {
  customer: "客户",
  supplier: "供应商",
  product: "产品",
  sales_order: "销售订单",
  purchase_order: "采购订单",
  invoice: "发票",
  employee: "员工",
  work_order: "生产工单",
};

/** Display order of groups: follows the backend precedence, unknown types last. */
const TYPE_ORDER = [
  "customer", "supplier", "product", "sales_order", "purchase_order",
  "invoice", "employee", "work_order",
];

export const SEARCH_TYPE_LABEL = TYPE_LABEL;

/** Extract the hash-route page id from a result href (`#/sales` → `sales`). */
export function pageIdFromHref(href: string): string {
  const m = /^#\/?([^?#]*)/.exec(href ?? "");
  return (m?.[1] ?? "").replace(/\/+$/, "");
}

function typeLabel(t: string): string {
  return TYPE_LABEL[t] ?? t;
}

function typeRank(t: string): number {
  const i = TYPE_ORDER.indexOf(t);
  return i === -1 ? TYPE_ORDER.length : i;
}

function errText(e: unknown): string {
  if (e instanceof ApiError) return e.message || "搜索失败";
  if (e instanceof Error) return e.message || "搜索失败";
  return "搜索失败";
}

interface Group {
  type: string;
  label: string;
  items: Array<{ result: SearchResult; index: number }>;
}

export function SearchResults({
  query,
  onSelect,
  onClose,
  footer,
  hint,
  variant = "panel",
  debounceMs = 200,
  limit = 20,
}: SearchResultsProps) {
  const q = query.trim();

  const [results, setResults] = useState<SearchResult[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // ------------------------------------------------ debounced search ----
  useEffect(() => {
    if (!q) {
      seqRef.current += 1; // cancel any in-flight response
      setResults([]);
      setTotal(0);
      setError(null);
      setLoading(false);
      setActiveIndex(0);
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(() => {
      searchApi
        .search(q, 1, limit)
        .then((res) => {
          if (!aliveRef.current || seq !== seqRef.current) return;
          const list = Array.isArray(res.results) ? res.results : [];
          // Keep the backend precedence order; stable within a type.
          const sorted = [...list].sort((a, b) => typeRank(a.type) - typeRank(b.type));
          setResults(sorted);
          setTotal(res.total ?? sorted.length);
          setActiveIndex(0);
        })
        .catch((e) => {
          if (!aliveRef.current || seq !== seqRef.current) return;
          setError(errText(e));
          setResults([]);
          setTotal(0);
          setActiveIndex(0);
        })
        .finally(() => {
          if (!aliveRef.current || seq !== seqRef.current) return;
          setLoading(false);
        });
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [q, limit, debounceMs, reloadTick]);

  // ------------------------------------------------------------ groups --
  const groups: Group[] = useMemo(() => {
    const map = new Map<string, SearchResult[]>();
    for (const r of results) {
      const list = map.get(r.type) ?? [];
      list.push(r);
      map.set(r.type, list);
    }
    const out: Group[] = [];
    let index = 0;
    for (const [type, items] of map) {
      out.push({
        type,
        label: typeLabel(type),
        items: items.map((result) => ({ result, index: index++ })),
      });
    }
    return out;
  }, [results]);

  /** Flat list in rendered order, for keyboard navigation. */
  const flat = useMemo(() => groups.flatMap((g) => g.items.map((it) => it.result)), [groups]);

  // keep the highlight inside bounds when results change
  useEffect(() => {
    setActiveIndex((i) => (flat.length === 0 ? 0 : Math.min(Math.max(0, i), flat.length - 1)));
  }, [flat]);

  const choose = useCallback(
    (result: SearchResult) => {
      onSelect(pageIdFromHref(result.href), result);
    },
    [onSelect],
  );

  const chooseActive = useCallback(() => {
    const r = flat[activeIndex];
    if (r) choose(r);
  }, [flat, activeIndex, choose]);

  // ----------------------------------------------------------- keyboard --
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Only handle Escape when there is something to close; the parent
        // palette may also listen for Escape, so do not stop propagation.
        if (onClose) {
          onClose();
        }
        return;
      }
      if (flat.length === 0) return;
      const isEditable = (() => {
        const t = e.target as HTMLElement | null;
        if (!t) return false;
        const tag = t.tagName;
        return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable;
      })();
      // Arrow keys only steer the list when the user is typing in a search box
      // (or nothing else is focused); avoid hijacking other controls.
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!isEditable && e.target !== document.body) return;
        e.preventDefault();
        setActiveIndex((i) => {
          if (e.key === "ArrowDown") return (i + 1) % flat.length;
          return (i - 1 + flat.length) % flat.length;
        });
      } else if (e.key === "Enter") {
        if (!isEditable) return;
        if (e.isComposing) return;
        e.preventDefault();
        chooseActive();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flat, chooseActive, onClose]);

  // scroll the active row into view
  useEffect(() => {
    if (!flat.length) return;
    const el = document.getElementById(`search-result-${activeIndex}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, flat.length]);

  const rootClass = variant === "inline" ? "stack" : "cmdk__results";
  const idleHint = hint ?? (
    <div className="cmdk__empty" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
      <Search size={13} /> 输入关键字搜索客户、供应商、产品、订单、发票、员工与工单…
    </div>
  );

  return (
    <div className={rootClass} role="listbox" aria-label="搜索结果" aria-busy={loading || undefined}>
      {!q ? (
        idleHint
      ) : loading && results.length === 0 ? (
        <div className="cmdk__empty" role="status" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
          <Loader2 size={14} className="spin" /> 正在搜索「{q}」…
        </div>
      ) : error ? (
        <div className="cmdk__empty" role="alert" style={{ color: "var(--danger)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <SearchX size={14} /> 搜索失败：{error}
          </div>
          <button
            className="btn btn--sm"
            style={{ marginTop: 8 }}
            onClick={() => setReloadTick((t) => t + 1)}
          >
            <RefreshCw size={12} /> 重试
          </button>
        </div>
      ) : results.length === 0 ? (
        <div className="cmdk__empty" role="status">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <SearchX size={14} /> 无结果
          </div>
          <div style={{ fontSize: 11, marginTop: 4, color: "var(--text-tertiary)" }}>
            没有找到与「{q}」匹配的业务对象（搜索范围受当前租户与角色权限限制）
          </div>
        </div>
      ) : (
        <>
          {groups.map((g) => (
            <div className="cmdk__section" key={g.type}>
              <div className="cmdk__section-title">
                {g.label}
                <span className="muted" style={{ marginLeft: 6, letterSpacing: 0, textTransform: "none" }}>
                  {g.items.length}
                </span>
              </div>
              {g.items.map(({ result, index }) => {
                const active = index === activeIndex;
                return (
                  <button
                    key={`${result.type}-${result.id}`}
                    id={`search-result-${index}`}
                    role="option"
                    aria-selected={active}
                    className="cmdk__item"
                    style={active ? { background: "var(--surface-hover)" } : undefined}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => choose(result)}
                  >
                    <span className="cmdk__item-main">
                      <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>
                        {typeLabel(result.type)}
                      </span>
                      <span>{result.title}</span>
                    </span>
                    <span className="cmdk__item-sub">{result.subtitle ?? result.href}</span>
                  </button>
                );
              })}
            </div>
          ))}
          <div
            className="row muted"
            style={{
              gap: 8, padding: "6px 8px 2px", fontSize: 10.5, borderTop: "1px solid var(--border)",
              marginTop: 4, flexWrap: "wrap",
            }}
          >
            <span>共 {total} 条{total > results.length ? `，显示前 ${results.length} 条` : ""}</span>
            <span style={{ marginLeft: "auto", display: "inline-flex", gap: 8 }}>
              <span>↑↓ 选择</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                <CornerDownLeft size={10} /> 打开
              </span>
              <span>Esc 关闭</span>
            </span>
          </div>
        </>
      )}
      {q && footer ? <div style={{ marginTop: 4 }}>{footer}</div> : null}
    </div>
  );
}

export default SearchResults;
