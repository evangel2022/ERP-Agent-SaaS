import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Bell, CheckCheck, CircleAlert, Inbox, Loader2, Plus, RefreshCw, Trash2,
} from "lucide-react";
import { notificationApi } from "../../lib/api";
import type { NotificationItem } from "../../lib/api";
import { ApiError } from "../../lib/http";
import { Modal, Tabs } from "../../components/ui/DataTable";
import { KpiCard } from "../../components/ui/Widgets";

// ---------------------------------------------------------------- helpers --

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "当前角色无权执行该操作（权限不足）";
    return e.message || "请求失败";
  }
  if (e instanceof Error) return e.message || "请求失败";
  return "未知错误";
}

/** `2026-12-14T12:09:31.981Z` → `2026-12-14 20:09` (local time). */
function fmtTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const CATEGORIES = ["approval", "agent", "stock", "finance", "automation", "system"] as const;
type Category = (typeof CATEGORIES)[number];

const CATEGORY_LABEL: Record<string, string> = {
  approval: "审批",
  agent: "Agent",
  stock: "库存",
  finance: "财务",
  automation: "自动化",
  system: "系统",
};

const CATEGORY_TONE: Record<string, string> = {
  approval: "badge--warning",
  agent: "badge--info",
  stock: "badge--warning",
  finance: "badge--success",
  automation: "badge--info",
  system: "badge--neutral",
};

const catLabel = (c: string) => CATEGORY_LABEL[c] ?? c;
const catTone = (c: string) => CATEGORY_TONE[c] ?? "badge--neutral";

/** Card row visual tone (`.notif--{tone}` / `.notif__dot--{tone}`). */
const CATEGORY_ROW_TONE: Record<string, "info" | "warning" | "danger"> = {
  approval: "warning",
  agent: "info",
  stock: "warning",
  finance: "info",
  automation: "info",
  system: "info",
};
const catRowTone = (c: string) => CATEGORY_ROW_TONE[c] ?? "info";

/** Server rows include `read` and `createdBy` that the hand-written api.ts type omits. */
type NotificationView = NotificationItem & { read?: boolean; createdBy?: string | null };

// ---------------------------------------------------------------- hook -----

/** Resolve a notifier: use the parent-provided one, or a local fallback banner. */
function useNotifier(onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void) {
  const [local, setLocal] = useState<{ text: string; tone: "info" | "success" | "warning" | "danger" } | null>(null);
  const notify = useCallback(
    (text: string, tone: "info" | "success" | "warning" | "danger" = "info") => {
      if (onNotify) onNotify(text, tone);
      else setLocal({ text, tone });
    },
    [onNotify],
  );
  useEffect(() => {
    if (!local) return;
    const t = setTimeout(() => setLocal(null), 4200);
    return () => clearTimeout(t);
  }, [local]);
  const node = local ? (
    <div className={`callout callout--${local.tone}`} role="status">
      <CircleAlert size={13} />
      <div>{local.text}</div>
    </div>
  ) : null;
  return { notify, node };
}

function LoadingBlock({ text = "正在加载…" }: { text?: string }) {
  return (
    <div className="empty-inline state-block" role="status">
      <Loader2 size={16} className="spin" style={{ display: "inline", verticalAlign: "-3px", marginRight: 6 }} />
      {text}
    </div>
  );
}

function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="empty-block state-block" role="alert">
      <div className="empty-block__icon"><CircleAlert size={20} /></div>
      <h3>加载失败</h3>
      <p>{message}</p>
      <button className="btn btn--sm" onClick={onRetry}>
        <RefreshCw size={12} /> 重试
      </button>
    </div>
  );
}

function StateBlock({
  loading, error, onRetry, children,
}: { loading: boolean; error: string | null; onRetry: () => void; children: ReactNode }) {
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorBlock message={error} onRetry={onRetry} />;
  return <>{children}</>;
}

// ============================================================ NOTIFICATIONS ==

export function NotificationsPage({
  onNotify,
  tenantId,
}: {
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  tenantId?: string;
} = {}) {
  void tenantId;
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [items, setItems] = useState<NotificationView[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [cCategory, setCCategory] = useState<Category>("system");
  const [cTitle, setCTitle] = useState("");
  const [cBody, setCBody] = useState("");
  const [cError, setCError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const category = tab === "all" ? undefined : tab;
      const res = await notificationApi.list({ unread: unreadOnly || undefined, category, limit: 100 });
      setItems((res.notifications ?? []) as NotificationView[]);
      setUnreadCount(res.unreadCount ?? 0);
      setTotal(res.total ?? 0);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [tab, unreadOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const isRead = (n: NotificationView) => Boolean(n.read) || Boolean(n.readAt);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const n of items) c[n.category] = (c[n.category] ?? 0) + 1;
    return c;
  }, [items]);

  const tabs = [
    { id: "all", label: "全部" },
    ...CATEGORIES.map((c) => ({ id: c, label: catLabel(c), count: tab === c ? undefined : counts[c] })),
  ];

  const markRead = async (n: NotificationView) => {
    if (isRead(n)) return;
    setBusy(true);
    try {
      const res = await notificationApi.read(n.id);
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, readAt: res.notification.readAt ?? new Date().toISOString() } : x)));
      setUnreadCount(res.unreadCount ?? Math.max(0, unreadCount - 1));
      notify("已标记为已读", "success");
    } catch (e) {
      notify(`标记已读失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  const readAll = async () => {
    if (unreadCount === 0) return;
    setBusy(true);
    try {
      const res = await notificationApi.readAll();
      notify(`已将 ${res.marked} 条通知标记为已读`, "success");
      await load();
    } catch (e) {
      notify(`全部已读失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (n: NotificationView) => {
    setBusy(true);
    try {
      await notificationApi.remove(n.id);
      notify(`已删除通知：${n.title}`, "info");
      await load();
    } catch (e) {
      notify(`删除失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  const submitCreate = async () => {
    setCError("");
    if (!cTitle.trim()) return setCError("请输入通知标题");
    setBusy(true);
    try {
      await notificationApi.create({
        category: cCategory,
        title: cTitle.trim(),
        body: cBody.trim() || undefined,
      });
      notify(`已创建${catLabel(cCategory)}通知`, "success");
      setCreateOpen(false);
      setCTitle("");
      setCBody("");
      setCCategory("system");
      await load();
    } catch (e) {
      setCError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const unreadInView = items.filter((n) => !isRead(n)).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">通知中心</h1>
          <p className="page-sub">持久化站内通知 · 支持未读筛选、分类、标记已读与删除（按当前租户与账号隔离）</p>
        </div>
        <div className="page-actions">
          <button className="btn btn--sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={12} className={loading && items.length === 0 ? "spin" : undefined} /> 刷新
          </button>
          <button className="btn" onClick={() => void readAll()} disabled={busy || unreadCount === 0}>
            <CheckCheck size={13} /> 全部已读{unreadCount > 0 ? `（${unreadCount}）` : ""}
          </button>
          <button className="btn btn--primary" onClick={() => { setCError(""); setCreateOpen(true); }}>
            <Plus size={13} /> 创建测试通知
          </button>
        </div>
      </div>
      {noticeNode}

      <div className="kpi-grid">
        <KpiCard
          label="全部通知"
          value={String(total)}
          icon={<Bell size={13} />}
          hint={`当前筛选下 ${items.length} 条`}
        />
        <KpiCard
          label="未读"
          value={String(unreadCount)}
          icon={<Inbox size={13} />}
          tone={unreadCount > 0 ? "warning" : "default"}
          hint={`当前视图未读 ${unreadInView} 条`}
        />
        <KpiCard label="已读" value={String(Math.max(0, total - unreadCount))} icon={<CheckCheck size={13} />} />
        <KpiCard label="分类" value={String(CATEGORIES.length)} icon={<Bell size={13} />} hint="approval / agent / stock / finance / automation / system" />
      </div>

      <div className="row" style={{ marginTop: 16, gap: 12, flexWrap: "wrap" }}>
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
        <label className="row muted" style={{ gap: 6, fontSize: 12, marginLeft: "auto", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
            aria-label="仅看未读"
          />
          仅看未读
        </label>
      </div>

      <StateBlock loading={loading && items.length === 0} error={loading ? null : error} onRetry={() => void load()}>
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body" style={{ paddingTop: 8 }}>
            {loading ? (
              <div className="muted" style={{ fontSize: 11.5, padding: "4px 0 8px" }}>
                <Loader2 size={12} className="spin" style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
                正在刷新…
              </div>
            ) : null}
            {items.length === 0 ? (
              <div className="empty-block">
                <div className="empty-block__icon"><Inbox size={20} /></div>
                <h3>{unreadOnly ? "当前筛选下没有未读通知" : tab === "all" ? "还没有通知" : `没有「${catLabel(tab)}」分类的通知`}</h3>
                <p>
                  {unreadOnly
                    ? "可以取消“仅看未读”查看全部通知。"
                    : "自动化规则执行、审批请求与测试通知都会出现在这里；也可以点击“创建测试通知”写入一条真实通知。"}
                </p>
              </div>
            ) : (
              items.map((n) => {
                const read = isRead(n);
                const tone = catTone(n.category);
                return (
                  <div
                    key={n.id}
                    className={`notif notif--${catRowTone(n.category)}`}
                    style={{ opacity: read ? 0.72 : 1 }}
                  >
                    <span className={`notif__dot notif__dot--${catRowTone(n.category)}`} />
                    <div className="notif__body" style={{ minWidth: 0 }}>
                      <div className="notif__title" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        {!read ? <span className="badge badge--danger" style={{ fontSize: 9.5, padding: "0 5px" }}>未读</span> : null}
                        <span>{n.title}</span>
                        <span className={`badge ${tone}`}>{catLabel(n.category)}</span>
                      </div>
                      {n.body ? <div className="notif__text" style={{ whiteSpace: "pre-wrap" }}>{n.body}</div> : null}
                      {n.objectType || n.objectId ? (
                        <div className="muted mono" style={{ fontSize: 10.5, marginTop: 2 }}>
                          {n.objectType ?? ""}{n.objectId ? ` · ${n.objectId}` : ""}
                        </div>
                      ) : null}
                    </div>
                    <div className="stack" style={{ alignItems: "flex-end", gap: 4, marginLeft: 8, flex: "0 0 auto" }}>
                      <span className="notif__ts mono" style={{ fontSize: 10.5 }}>{fmtTime(n.createdAt)}</span>
                      <div className="row" style={{ gap: 4 }}>
                        {!read ? (
                          <button className="btn btn--sm" disabled={busy} onClick={() => void markRead(n)}>
                            标记已读
                          </button>
                        ) : null}
                        <button
                          className="icon-button"
                          aria-label="删除通知"
                          title="删除通知"
                          disabled={busy}
                          onClick={() => void remove(n)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </StateBlock>

      <div className="callout callout--info" style={{ marginTop: 14 }}>
        <Bell size={13} />
        <div>
          通知由后端 <span className="mono">/api/notifications</span> 持久化：租户级通知对所有成员可见，
          指定用户的通知仅本人可见；未读/已读状态与删除均写入后端并记录审计。
        </div>
      </div>

      {/* ------------------------------------------------- create modal --- */}
      <Modal
        open={createOpen}
        title="创建测试通知"
        onClose={() => { if (!busy) setCreateOpen(false); }}
        footer={
          <>
            <button className="btn" onClick={() => setCreateOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitCreate()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建通知
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">分类</span>
            <select className="input" value={cCategory} onChange={(e) => setCCategory(e.target.value as Category)} aria-label="通知分类">
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{catLabel(c)}（{c}）</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">标题</span>
            <input
              className="input"
              value={cTitle}
              onChange={(e) => setCTitle(e.target.value)}
              aria-label="通知标题"
              placeholder="例如 例行盘点提醒"
            />
          </label>
          <label className="field">
            <span className="field__label">正文（可选）</span>
            <textarea
              className="cp-input"
              rows={4}
              value={cBody}
              onChange={(e) => setCBody(e.target.value)}
              aria-label="通知正文"
              placeholder="通知的详细说明"
            />
          </label>
          <div className="callout callout--info">
            <Inbox size={13} />
            <div>创建后会真实写入后端（租户级通知），并出现在本页列表中，可用于验证未读/已读与删除流程。</div>
          </div>
          {cError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{cError}</div></div> : null}
        </div>
      </Modal>
    </>
  );
}
