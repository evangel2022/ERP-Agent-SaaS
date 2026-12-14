import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, SlidersHorizontal, X,
} from "lucide-react";

// ---------------------------------------------------------------- DataTable --

export interface Column<T> {
  key: string;
  header: string;
  render?: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number;
  align?: "left" | "right";
  width?: string;
}

export function DataTable<T extends object>({
  columns,
  rows,
  getKey,
  onRowClick,
  emptyText = "没有符合条件的记录",
  pageSize = 8,
  selectable,
  onSelectionChange,
  initialSort,
}: {
  columns: Column<T>[];
  rows: T[];
  getKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  emptyText?: string;
  pageSize?: number;
  selectable?: boolean;
  onSelectionChange?: (keys: string[]) => void;
  initialSort?: { key: string; dir: "asc" | "desc" };
}) {
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(initialSort ?? null);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const out = [...rows].sort((a, b) => {
      const av = col.sortValue!(a);
      const bv = col.sortValue!(b);
      if (av === bv) return 0;
      const r = av < bv ? -1 : 1;
      return sort.dir === "asc" ? r : -r;
    });
    return out;
  }, [rows, sort, columns]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pageCount);
  const slice = sorted.slice((current - 1) * pageSize, current * pageSize);

  useEffect(() => setPage(1), [rows.length]);

  const toggle = (k: string) => {
    const next = new Set(selected);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setSelected(next);
    onSelectionChange?.([...next]);
  };

  const toggleAll = () => {
    const next = new Set(selected.size === slice.length ? [] : slice.map(getKey));
    setSelected(next);
    onSelectionChange?.([...next]);
  };

  const onSort = (key: string) => {
    setSort((s) =>
      s?.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" },
    );
  };

  return (
    <div className="dt">
      <div className="dt__scroll">
        <table className="dt__table">
          <thead>
            <tr>
              {selectable ? (
                <th className="dt__check">
                  <input
                    type="checkbox"
                    aria-label="全选本页"
                    checked={slice.length > 0 && selected.size === slice.length}
                    onChange={toggleAll}
                  />
                </th>
              ) : null}
              {columns.map((c) => (
                <th
                  key={c.key}
                  style={{ width: c.width, textAlign: c.align === "right" ? "right" : "left" }}
                  aria-sort={
                    sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined
                  }
                >
                  {c.sortValue ? (
                    <button className="dt__sort" onClick={() => onSort(c.key)}>
                      {c.header}
                      {sort?.key === c.key ? (
                        sort.dir === "asc" ? (
                          <ArrowUp size={11} />
                        ) : (
                          <ArrowDown size={11} />
                        )
                      ) : (
                        <ArrowUpDown size={11} style={{ opacity: 0.35 }} />
                      )}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.length === 0 ? (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0)} className="dt__empty">
                  {emptyText}
                </td>
              </tr>
            ) : (
              slice.map((row) => {
                const k = getKey(row);
                return (
                  <tr
                    key={k}
                    className={onRowClick ? "dt__row--clickable" : ""}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onRowClick(row);
                            }
                          }
                        : undefined
                    }
                  >
                    {selectable ? (
                      <td className="dt__check" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`选择 ${k}`}
                          checked={selected.has(k)}
                          onChange={() => toggle(k)}
                        />
                      </td>
                    ) : null}
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        style={{ textAlign: c.align === "right" ? "right" : "left" }}
                        className={c.align === "right" ? "dt__num" : undefined}
                      >
                        {c.render ? c.render(row) : String((row as Record<string, unknown>)[c.key] ?? "")}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {pageCount > 1 || sorted.length > 0 ? (
        <div className="dt__footer">
          <span className="muted" style={{ fontSize: 11.5 }}>
            共 {sorted.length} 条 · 第 {current} / {pageCount} 页
          </span>
          <div className="dt__pager">
            <button
              className="icon-button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={current <= 1}
              aria-label="上一页"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              className="icon-button"
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              disabled={current >= pageCount}
              aria-label="下一页"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- FilterBar --

export interface FilterDef {
  id: string;
  label: string;
  options: { value: string; label: string }[];
}

export function FilterBar({
  query,
  onQuery,
  placeholder = "搜索…",
  filters = [],
  values,
  onFilterChange,
  actions,
}: {
  query: string;
  onQuery: (q: string) => void;
  placeholder?: string;
  filters?: FilterDef[];
  values: Record<string, string>;
  onFilterChange: (id: string, value: string) => void;
  actions?: ReactNode;
}) {
  return (
    <div className="filterbar">
      <label className="searchbox">
        <Search size={14} />
        <input
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
        />
        {query ? (
          <button className="searchbox__clear" onClick={() => onQuery("")} aria-label="清除搜索">
            <X size={12} />
          </button>
        ) : null}
      </label>
      {filters.map((f) => (
        <label className="select" key={f.id}>
          <SlidersHorizontal size={12} />
          <select
            value={values[f.id] ?? ""}
            onChange={(e) => onFilterChange(f.id, e.target.value)}
            aria-label={f.label}
          >
            <option value="">{f.label}：全部</option>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {f.label}：{o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>{actions}</div>
    </div>
  );
}

// -------------------------------------------------------------------- Tabs ---

export function Tabs({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: string; label: string; count?: number }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          className={`tabs__item${value === t.id ? " tabs__item--active" : ""}`}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {typeof t.count === "number" ? <span className="tabs__count">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Drawer ---

export function Drawer({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 480,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="drawer-root" role="dialog" aria-modal="true" aria-label={title}>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" style={{ width }}>
        <header className="drawer__head">
          <div style={{ minWidth: 0 }}>
            <h2 className="drawer__title">{title}</h2>
            {subtitle ? <p className="drawer__sub">{subtitle}</p> : null}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </header>
        <div className="drawer__body">{children}</div>
        {footer ? <footer className="drawer__foot">{footer}</footer> : null}
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------- Modal ---

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  tone = "info",
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  tone?: "info" | "warning" | "danger";
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-root" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-scrim" onClick={onClose} />
      <div className={`modal modal--${tone}`}>
        <header className="modal__head">
          <h2 className="modal__title">{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </header>
        <div className="modal__body">{children}</div>
        {footer ? <footer className="modal__foot">{footer}</footer> : null}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- Toast ---

export interface ToastMsg {
  id: number;
  text: string;
  tone: "info" | "success" | "warning" | "danger";
  detail?: string;
}

export function ToastStack({ items, onDismiss }: { items: ToastMsg[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast toast--${t.tone}`}>
          <div style={{ minWidth: 0 }}>
            <div className="toast__text">{t.text}</div>
            {t.detail ? <div className="toast__detail">{t.detail}</div> : null}
          </div>
          <button className="icon-button" onClick={() => onDismiss(t.id)} aria-label="关闭提示">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

// ----------------------------------------------------------------- Progress --

export function ProgressBar({ value, tone = "accent" }: { value: number; tone?: "accent" | "success" | "warning" | "danger" }) {
  return (
    <div className="progress" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className={`progress__fill progress__fill--${tone}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}
