/**
 * Notification centre (OSS 0.2.0) — persisted per-tenant notifications.
 *
 *   • a row with user_id IS NULL is tenant-wide (visible to every user of the tenant)
 *   • otherwise it is visible only to that user
 *   • visibility is always restricted to the caller's tenant
 *
 * This replaces the old OSS 0.1.0 behaviour where notifications were derived
 * from audit events.
 */
import { getRoute, postRoute, deleteRoute } from "../http.js";
import { all, get, run } from "../db/client.js";
import { badRequest, notFound, forbidden } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, requireId } from "../lib/validate.js";
import { nowIso, uuid } from "../lib/util.js";

const CATEGORIES = ["approval", "agent", "stock", "finance", "automation", "system"] as const;

const mapNotification = (r: Record<string, unknown>) => ({
  id: r.id,
  userId: r.user_id ?? null,
  category: r.category,
  title: r.title,
  body: r.body ?? null,
  objectType: r.object_type ?? null,
  objectId: r.object_id ?? null,
  read: Boolean(r.read_at),
  readAt: r.read_at ?? null,
  createdBy: r.created_by ?? null,
  createdAt: r.created_at,
});

function unreadCountFor(tenantId: string, userId: string): number {
  return (get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM notifications
     WHERE tenant_id = ? AND (user_id IS NULL OR user_id = ?) AND read_at IS NULL`,
    tenantId, userId,
  )?.n ?? 0);
}

function getVisibleRow(tenantId: string, userId: string, id: string): Record<string, unknown> | undefined {
  return get<Record<string, unknown>>(
    `SELECT * FROM notifications WHERE id = ? AND tenant_id = ? AND (user_id IS NULL OR user_id = ?)`,
    id, tenantId, userId,
  );
}

export function registerNotificationRoutes(): void {
  // -------------------------------------------------------------------- list
  getRoute("/api/notifications", (ctx) => {
    const t = ctx.session!.tenantId;
    const u = ctx.session!.userId;

    const unreadRaw = (ctx.query.get("unread") ?? "").trim().toLowerCase();
    const unreadOnly = unreadRaw === "1" || unreadRaw === "true";
    const category = (ctx.query.get("category") ?? "").trim();
    const limitRaw = Number(ctx.query.get("limit") ?? 100);
    const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, Math.floor(limitRaw))) : 100;

    const where: string[] = ["tenant_id = ?", "(user_id IS NULL OR user_id = ?)"];
    const params: Array<string | number> = [t, u];
    if (unreadOnly) where.push("read_at IS NULL");
    if (category) {
      where.push("category = ?");
      params.push(category);
    }

    const rows = all<Record<string, unknown>>(
      `SELECT * FROM notifications WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`,
      ...params, limit,
    );
    const total = (get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM notifications WHERE ${where.join(" AND ")}`,
      ...params,
    )?.n ?? 0);

    return {
      notifications: rows.map(mapNotification),
      unreadCount: unreadCountFor(t, u),
      total,
      limit,
    };
  }, { perm: "read:all" });

  // -------------------------------------------------------------- create
  postRoute("/api/notifications", (ctx) => {
    requirePermission(ctx.session!, "write:notifications");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);

    const category = str(body, "category", { max: 40 });
    if (!(CATEGORIES as readonly string[]).includes(category)) {
      throw badRequest(`Field "category" must be one of: ${CATEGORIES.join(", ")}`);
    }
    const title = str(body, "title", { max: 200 });
    const text = str(body, "body", { optional: true, max: 2000 });
    const objectType = str(body, "objectType", { optional: true, max: 60 });
    const objectId = str(body, "objectId", { optional: true, max: 120 });

    let userId: string | null = null;
    if (body.userId !== undefined && body.userId !== null && body.userId !== "") {
      const target = requireId(str(body, "userId"), "userId");
      const user = get<{ id: string; name: string }>(
        "SELECT id, name FROM users WHERE tenant_id = ? AND id = ?", t, target);
      if (!user) throw badRequest("userId does not belong to the current tenant");
      userId = user.id;
    }

    const id = uuid();
    const now = nowIso();
    run(
      `INSERT INTO notifications (id, tenant_id, user_id, category, title, body, object_type, object_id, read_at, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id, t, userId, category, title, text || null, objectType || null, objectId || null, null, ctx.session!.email, now,
    );
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "NOTIFICATION_CREATED",
      object: id, detail: `category=${category} user=${userId ?? "tenant-wide"} ${title}`.slice(0, 500),
    });
    return { notification: mapNotification(get<Record<string, unknown>>("SELECT * FROM notifications WHERE id = ?", id)!) };
  }, { perm: "write:notifications" });

  // ---------------------------------------------------------- unread count
  // registered before "/api/notifications/:id/..." routes: it is a literal path
  // under the same prefix and must not be shadowed by parameter routes.
  getRoute("/api/notifications/unread-count", (ctx) => {
    const count = unreadCountFor(ctx.session!.tenantId, ctx.session!.userId);
    return { count };
  }, { perm: "read:all" });

  // -------------------------------------------------------------- read-all
  postRoute("/api/notifications/read-all", (ctx) => {
    const t = ctx.session!.tenantId;
    const u = ctx.session!.userId;
    const now = nowIso();
    const r = run(
      "UPDATE notifications SET read_at = ? WHERE tenant_id = ? AND (user_id IS NULL OR user_id = ?) AND read_at IS NULL",
      now, t, u,
    );
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "NOTIFICATIONS_READ_ALL",
      object: u, detail: `marked=${r.changes}`,
    });
    return { ok: true, marked: r.changes, unreadCount: 0, count: 0 };
  }, { perm: "read:all" });

  // -------------------------------------------------------------- mark read
  postRoute("/api/notifications/:id/read", (ctx) => {
    const t = ctx.session!.tenantId;
    const u = ctx.session!.userId;
    const id = requireId(ctx.params.id, "notification id");
    const row = getVisibleRow(t, u, id);
    if (!row) {
      // do not reveal whether the id exists in another tenant / another user's inbox
      const exists = get<{ id: string }>("SELECT id FROM notifications WHERE tenant_id = ? AND id = ?", t, id);
      if (exists) throw forbidden("无权访问该通知");
      throw notFound("通知不存在");
    }
    if (!row.read_at) {
      run("UPDATE notifications SET read_at = ? WHERE id = ? AND tenant_id = ? AND (user_id IS NULL OR user_id = ?)",
        nowIso(), id, t, u);
    }
    return {
      notification: mapNotification(getVisibleRow(t, u, id)!),
      unreadCount: unreadCountFor(t, u),
    };
  }, { perm: "read:all" });

  // -------------------------------------------------------------- delete
  deleteRoute("/api/notifications/:id", (ctx) => {
    requirePermission(ctx.session!, "write:notifications");
    const t = ctx.session!.tenantId;
    const u = ctx.session!.userId;
    const id = requireId(ctx.params.id, "notification id");
    const row = get<Record<string, unknown>>("SELECT * FROM notifications WHERE tenant_id = ? AND id = ?", t, id);
    if (!row) throw notFound("通知不存在");
    // a personal notification belongs to its recipient; tenant-wide rows can be
    // deleted by anyone holding write:notifications within the tenant.
    if (row.user_id !== null && row.user_id !== undefined && String(row.user_id) !== u) {
      // allow admins (write:users) to clean up other users' rows; everyone else is refused
      if (!get("SELECT 1 FROM users WHERE tenant_id = ? AND id = ? AND role = 'admin'", t, u)) {
        throw forbidden("无权删除他人的通知");
      }
    }
    run("DELETE FROM notifications WHERE id = ? AND tenant_id = ?", id, t);
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "NOTIFICATION_DELETED",
      object: id, detail: `${String(row.category)} ${String(row.title)}`.slice(0, 500),
    });
    return { ok: true, deletedId: id };
  }, { perm: "write:notifications" });
}
