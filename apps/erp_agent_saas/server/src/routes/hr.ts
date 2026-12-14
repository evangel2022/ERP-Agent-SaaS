/**
 * HR module (OSS 0.2.0, C2) — departments, positions, employees and the
 * employee change ledger.
 *
 * SENSITIVE DATA: every route calls `requireHrAccess(...)` (read:hr for reads,
 * write:hr for writes) so roles without HR permission receive 403. Note the
 * module intentionally stores NO salary / bank / payroll fields — these are
 * out of scope for the OSS edition (see /api/meta notImplemented.payroll).
 *
 * All queries are filtered by the session tenant; ids are uuids; timestamps
 * are ISO-8601 UTC.
 */
import { getRoute, postRoute, patchRoute } from "../http.js";
import { all, get, run, withTransaction } from "../db/client.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { requireHrAccess } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, oneOf, requireId } from "../lib/validate.js";
import { nowIso, uuid } from "../lib/util.js";

const EMPLOYEE_STATUSES = ["active", "probation", "leave", "terminated"] as const;
type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

const CHANGE_TYPES = ["transfer", "promotion", "status_change", "termination"] as const;
type ChangeType = (typeof CHANGE_TYPES)[number];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function optionalEmail(body: Record<string, unknown>, key: string): string | null {
  const v = str(body, key, { optional: true, max: 200 });
  if (!v) return null;
  if (!EMAIL_RE.test(v)) throw badRequest(`Field "${key}" must be a valid email address`);
  return v.toLowerCase();
}

function optionalDate(body: Record<string, unknown>, key: string): string | null {
  const v = str(body, key, { optional: true, max: 40 });
  if (!v) return null;
  if (!Number.isFinite(Date.parse(v))) throw badRequest(`Field "${key}" must be an ISO date`);
  return v;
}

// ------------------------------------------------------------- mappers ---

const mapDepartment = (r: Record<string, unknown>) => ({
  id: String(r.id),
  code: String(r.code),
  name: String(r.name),
  managerName: (r.manager_name as string | null) ?? null,
  employeeCount: Number(r.employee_count ?? 0),
  createdAt: String(r.created_at),
});

const mapPosition = (r: Record<string, unknown>) => ({
  id: String(r.id),
  title: String(r.title),
  grade: (r.grade as string | null) ?? null,
  departmentId: (r.department_id as string | null) ?? null,
  departmentName: (r.department_name as string | null) ?? null,
  createdAt: String(r.created_at),
});

const mapEmployee = (r: Record<string, unknown>) => ({
  id: String(r.id),
  employeeNo: String(r.employee_no),
  name: String(r.name),
  email: (r.email as string | null) ?? null,
  phone: (r.phone as string | null) ?? null,
  departmentId: (r.department_id as string | null) ?? null,
  departmentName: (r.department_name as string | null) ?? null,
  positionId: (r.position_id as string | null) ?? null,
  positionTitle: (r.position_title as string | null) ?? null,
  positionName: (r.position_title as string | null) ?? null,
  managerId: (r.manager_id as string | null) ?? null,
  status: String(r.status),
  hireDate: (r.hire_date as string | null) ?? null,
  terminationDate: (r.termination_date as string | null) ?? null,
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

const mapChange = (r: Record<string, unknown>) => ({
  id: String(r.id),
  changeType: String(r.change_type),
  fromValue: (r.from_value as string | null) ?? null,
  toValue: (r.to_value as string | null) ?? null,
  effectiveDate: String(r.effective_date),
  reason: (r.reason as string | null) ?? null,
  createdBy: String(r.created_by ?? ""),
  createdAt: String(r.created_at),
});

// ------------------------------------------------------------- queries ---

const EMPLOYEE_SELECT = `
  SELECT e.*, d.name AS department_name, pos.title AS position_title
  FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
  LEFT JOIN positions pos ON pos.id = e.position_id AND pos.tenant_id = e.tenant_id`;

function loadEmployee(tenantId: string, id: string): Record<string, unknown> | undefined {
  return get<Record<string, unknown>>(`${EMPLOYEE_SELECT} WHERE e.tenant_id = ? AND e.id = ?`, tenantId, id);
}

function departmentName(tenantId: string, id: string | null | undefined): string | null {
  if (!id) return null;
  const row = get<{ name: string }>("SELECT name FROM departments WHERE tenant_id = ? AND id = ?", tenantId, id);
  return row ? row.name : null;
}

// -------------------------------------------------------------- routes ---

export function registerHrRoutes(): void {
  // ----------------------------------------------------- departments ---

  getRoute("/api/hr/departments", (ctx) => {
    requireHrAccess(ctx.session!, false);
    const t = ctx.session!.tenantId;
    const rows = all<Record<string, unknown>>(
      `SELECT d.*, (SELECT COUNT(*) FROM employees e WHERE e.tenant_id = d.tenant_id AND e.department_id = d.id AND e.status != 'terminated') AS employee_count
       FROM departments d WHERE d.tenant_id = ? ORDER BY d.code, d.name`, t);
    const items = rows.map(mapDepartment);
    return { items, departments: items };
  }, { perm: "read:all" });

  postRoute("/api/hr/departments", (ctx) => {
    requireHrAccess(ctx.session!, true);
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const code = str(body, "code", { max: 40 });
    const name = str(body, "name", { max: 120 });
    const managerName = str(body, "managerName", { optional: true, max: 120 }) || null;
    if (get("SELECT 1 FROM departments WHERE tenant_id = ? AND code = ?", t, code)) {
      throw conflict(`部门代码 ${code} 已存在`);
    }
    const id = uuid();
    run(
      "INSERT INTO departments (id, tenant_id, code, name, manager_name, created_at) VALUES (?,?,?,?,?,?)",
      id, t, code, name, managerName, nowIso(),
    );
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "HR_DEPARTMENT_CREATED",
      object: id, detail: `${code} ${name}`,
    });
    const row = get<Record<string, unknown>>("SELECT * FROM departments WHERE tenant_id = ? AND id = ?", t, id)!;
    return { department: mapDepartment(row) };
  }, { perm: "read:all" });

  // ------------------------------------------------------- positions ---

  getRoute("/api/hr/positions", (ctx) => {
    requireHrAccess(ctx.session!, false);
    const t = ctx.session!.tenantId;
    const departmentId = ctx.query.get("departmentId") ?? "";
    const rows = all<Record<string, unknown>>(
      `SELECT p.*, d.name AS department_name FROM positions p
       LEFT JOIN departments d ON d.id = p.department_id AND d.tenant_id = p.tenant_id
       WHERE p.tenant_id = ? ORDER BY p.department_id, p.title`, t);
    const items = rows.map(mapPosition).filter((p) => !departmentId || p.departmentId === departmentId);
    return { items, positions: items };
  }, { perm: "read:all" });

  postRoute("/api/hr/positions", (ctx) => {
    requireHrAccess(ctx.session!, true);
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const title = str(body, "title", { max: 120 });
    const grade = str(body, "grade", { optional: true, max: 40 }) || null;
    const deptRaw = str(body, "departmentId", { optional: true });
    const departmentId = deptRaw ? requireId(deptRaw, "departmentId") : null;
    if (departmentId && !get("SELECT 1 FROM departments WHERE tenant_id = ? AND id = ?", t, departmentId)) {
      throw notFound("部门不存在");
    }
    const id = uuid();
    run(
      "INSERT INTO positions (id, tenant_id, title, grade, department_id, created_at) VALUES (?,?,?,?,?,?)",
      id, t, title, grade, departmentId, nowIso(),
    );
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "HR_POSITION_CREATED",
      object: id, detail: `${title}${departmentId ? ` dept=${departmentId}` : ""}`,
    });
    const row = get<Record<string, unknown>>(
      `SELECT p.*, d.name AS department_name FROM positions p
       LEFT JOIN departments d ON d.id = p.department_id AND d.tenant_id = p.tenant_id
       WHERE p.tenant_id = ? AND p.id = ?`, t, id)!;
    return { position: mapPosition(row) };
  }, { perm: "read:all" });

  // ------------------------------------------------------- employees ---

  getRoute("/api/hr/employees", (ctx) => {
    requireHrAccess(ctx.session!, false);
    const t = ctx.session!.tenantId;
    const status = ctx.query.get("status") ?? "";
    const departmentId = ctx.query.get("departmentId") ?? "";
    const q = (ctx.query.get("q") ?? "").toLowerCase();
    const rows = all<Record<string, unknown>>(`${EMPLOYEE_SELECT} WHERE e.tenant_id = ? ORDER BY e.employee_no`, t);
    const items = rows.map(mapEmployee).filter((e) => {
      if (status && e.status !== status) return false;
      if (departmentId && e.departmentId !== departmentId) return false;
      if (q && !`${e.employeeNo} ${e.name} ${e.email ?? ""} ${e.phone ?? ""} ${e.departmentName ?? ""} ${e.positionTitle ?? ""}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    const byStatus: Record<string, number> = {};
    for (const e of items) byStatus[e.status] = (byStatus[e.status] ?? 0) + 1;
    return { items, employees: items, total: items.length, byStatus };
  }, { perm: "read:all" });

  getRoute("/api/hr/employees/:id", (ctx) => {
    requireHrAccess(ctx.session!, false);
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "employee id");
    const row = loadEmployee(t, id);
    if (!row) throw notFound("员工不存在");
    const changes = all<Record<string, unknown>>(
      "SELECT * FROM employee_changes WHERE tenant_id = ? AND employee_id = ? ORDER BY created_at DESC, id DESC", t, id,
    ).map(mapChange);
    return {
      employee: mapEmployee(row),
      changes,
      departmentName: (row.department_name as string | null) ?? null,
      positionTitle: (row.position_title as string | null) ?? null,
    };
  }, { perm: "read:all" });

  postRoute("/api/hr/employees", (ctx) => {
    requireHrAccess(ctx.session!, true);
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const employeeNo = str(body, "employeeNo", { max: 40 });
    const name = str(body, "name", { max: 120 });
    const email = optionalEmail(body, "email");
    const phone = str(body, "phone", { optional: true, max: 40 }) || null;
    const deptRaw = str(body, "departmentId", { optional: true });
    const departmentId = deptRaw ? requireId(deptRaw, "departmentId") : null;
    const posRaw = str(body, "positionId", { optional: true });
    const positionId = posRaw ? requireId(posRaw, "positionId") : null;
    const hireDate = optionalDate(body, "hireDate") ?? nowIso().slice(0, 10);
    const status: EmployeeStatus = oneOf(body, "status", EMPLOYEE_STATUSES, { optional: true });

    if (departmentId && !get("SELECT 1 FROM departments WHERE tenant_id = ? AND id = ?", t, departmentId)) {
      throw notFound("部门不存在");
    }
    if (positionId && !get("SELECT 1 FROM positions WHERE tenant_id = ? AND id = ?", t, positionId)) {
      throw notFound("职位不存在");
    }
    if (get("SELECT 1 FROM employees WHERE tenant_id = ? AND employee_no = ?", t, employeeNo)) {
      throw conflict(`员工编号 ${employeeNo} 已存在`);
    }
    if (email && get("SELECT 1 FROM employees WHERE tenant_id = ? AND lower(email) = ? AND email IS NOT NULL", t, email)) {
      throw conflict(`邮箱 ${email} 已被其他员工使用`);
    }

    const id = uuid();
    withTransaction(() => {
      const now = nowIso();
      run(
        `INSERT INTO employees (id, tenant_id, employee_no, name, email, phone, department_id, position_id, status, hire_date, termination_date, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, t, employeeNo, name, email, phone, departmentId, positionId, status, hireDate, null, now, now,
      );
      run(
        `INSERT INTO employee_changes (id, tenant_id, employee_id, change_type, from_value, to_value, effective_date, reason, created_by, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        uuid(), t, id, "hire", null, departmentId ? (departmentName(t, departmentId) ?? departmentId) : null,
        hireDate, "入职", ctx.session!.email, now,
      );
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "HR_EMPLOYEE_CREATED",
      object: id, detail: `${employeeNo} ${name} status=${status}`,
    });
    return { employee: mapEmployee(loadEmployee(t, id)!) };
  }, { perm: "read:all" });

  patchRoute("/api/hr/employees/:id", (ctx) => {
    requireHrAccess(ctx.session!, true);
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "employee id");
    const existing = get<Record<string, unknown>>("SELECT * FROM employees WHERE tenant_id = ? AND id = ?", t, id);
    if (!existing) throw notFound("员工不存在");
    const body = asObject(ctx.body);

    const nextName = body.name !== undefined ? str(body, "name", { max: 120 }) : String(existing.name);
    const nextEmail = body.email !== undefined ? optionalEmail(body, "email") : ((existing.email as string | null) ?? null);
    const nextPhone = body.phone !== undefined ? (str(body, "phone", { optional: true, max: 40 }) || null) : ((existing.phone as string | null) ?? null);
    const nextDepartmentId = body.departmentId !== undefined
      ? (() => { const v = str(body, "departmentId", { optional: true }); return v ? requireId(v, "departmentId") : null; })()
      : ((existing.department_id as string | null) ?? null);
    const nextPositionId = body.positionId !== undefined
      ? (() => { const v = str(body, "positionId", { optional: true }); return v ? requireId(v, "positionId") : null; })()
      : ((existing.position_id as string | null) ?? null);
    const nextStatus: EmployeeStatus = body.status !== undefined
      ? oneOf(body, "status", EMPLOYEE_STATUSES)
      : (String(existing.status) as EmployeeStatus);

    if (nextDepartmentId && !get("SELECT 1 FROM departments WHERE tenant_id = ? AND id = ?", t, nextDepartmentId)) {
      throw notFound("部门不存在");
    }
    if (nextPositionId && !get("SELECT 1 FROM positions WHERE tenant_id = ? AND id = ?", t, nextPositionId)) {
      throw notFound("职位不存在");
    }
    if (nextEmail && get("SELECT 1 FROM employees WHERE tenant_id = ? AND lower(email) = ? AND email IS NOT NULL AND id != ?", t, nextEmail, id)) {
      throw conflict(`邮箱 ${nextEmail} 已被其他员工使用`);
    }

    const prevStatus = String(existing.status);
    const prevDepartmentId = (existing.department_id as string | null) ?? null;
    const prevPositionId = (existing.position_id as string | null) ?? null;
    const now = nowIso();
    const today = now.slice(0, 10);

    withTransaction(() => {
      run(
        `UPDATE employees SET name = ?, email = ?, phone = ?, department_id = ?, position_id = ?, status = ?, termination_date = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
        nextName, nextEmail, nextPhone, nextDepartmentId, nextPositionId, nextStatus,
        nextStatus === "terminated" ? (existing.termination_date as string | null) ?? today : (existing.termination_date as string | null) ?? null,
        now, t, id,
      );

      if (nextStatus !== prevStatus) {
        const reason = nextStatus === "terminated" ? "离职" : null;
        run(
          `INSERT INTO employee_changes (id, tenant_id, employee_id, change_type, from_value, to_value, effective_date, reason, created_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          uuid(), t, id, nextStatus === "terminated" ? "termination" : "status_change",
          prevStatus, nextStatus, today, reason, ctx.session!.email, now,
        );
      }
      if (nextDepartmentId !== prevDepartmentId) {
        run(
          `INSERT INTO employee_changes (id, tenant_id, employee_id, change_type, from_value, to_value, effective_date, reason, created_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          uuid(), t, id, "transfer",
          prevDepartmentId ? departmentName(t, prevDepartmentId) : null,
          nextDepartmentId ? departmentName(t, nextDepartmentId) : null,
          today, "部门调整", ctx.session!.email, now,
        );
      }
      if (nextPositionId !== prevPositionId) {
        const prevTitle = prevPositionId
          ? get<{ title: string }>("SELECT title FROM positions WHERE tenant_id = ? AND id = ?", t, prevPositionId)?.title ?? null
          : null;
        const nextTitle = nextPositionId
          ? get<{ title: string }>("SELECT title FROM positions WHERE tenant_id = ? AND id = ?", t, nextPositionId)?.title ?? null
          : null;
        run(
          `INSERT INTO employee_changes (id, tenant_id, employee_id, change_type, from_value, to_value, effective_date, reason, created_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          uuid(), t, id, "promotion", prevTitle, nextTitle, today, "职位调整", ctx.session!.email, now,
        );
      }
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "HR_EMPLOYEE_UPDATED",
      object: id, detail: `${nextName}${nextStatus !== prevStatus ? ` status ${prevStatus}->${nextStatus}` : ""}`,
    });
    const row = loadEmployee(t, id)!;
    return {
      employee: mapEmployee(row),
      changes: all<Record<string, unknown>>(
        "SELECT * FROM employee_changes WHERE tenant_id = ? AND employee_id = ? ORDER BY created_at DESC, id DESC", t, id,
      ).map(mapChange),
    };
  }, { perm: "read:all" });

  /**
   * Record an employee change and apply its sensible effect:
   *   transfer      → departmentName/toValue looked up as a department id or name
   *   promotion     → position/toValue looked up as a position id or title
   *   status_change → status = toValue (must be a valid status)
   *   termination   → status = terminated + termination_date
   */
  postRoute("/api/hr/employees/:id/change", (ctx) => {
    requireHrAccess(ctx.session!, true);
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "employee id");
    const existing = get<Record<string, unknown>>("SELECT * FROM employees WHERE tenant_id = ? AND id = ?", t, id);
    if (!existing) throw notFound("员工不存在");
    const body = asObject(ctx.body);
    const changeType: ChangeType = oneOf(body, "changeType", CHANGE_TYPES);
    const fromValue = str(body, "fromValue", { optional: true, max: 200 }) || null;
    const toValue = str(body, "toValue", { optional: true, max: 200 }) || null;
    const effectiveDate = optionalDate(body, "effectiveDate") ?? nowIso().slice(0, 10);
    const reason = str(body, "reason", { optional: true, max: 500 }) || null;
    const now = nowIso();

    let nextDepartmentId = (existing.department_id as string | null) ?? null;
    let nextPositionId = (existing.position_id as string | null) ?? null;
    let nextStatus = String(existing.status);
    let nextTerminationDate = (existing.termination_date as string | null) ?? null;
    let changeFrom = fromValue;
    let changeTo = toValue;

    if (changeType === "transfer") {
      if (!toValue) throw badRequest("transfer 变更需要提供 toValue（部门 ID 或部门名称）");
      const byId = get<{ id: string; name: string }>("SELECT id, name FROM departments WHERE tenant_id = ? AND id = ?", t, toValue);
      const dept = byId ?? get<{ id: string; name: string }>("SELECT id, name FROM departments WHERE tenant_id = ? AND name = ?", t, toValue);
      // The ledger keeps the human-readable department name. If the target is
      // not a registered department we still record the transfer (free-form
      // organisation change) and leave the department reference cleared.
      nextDepartmentId = dept ? dept.id : null;
      changeFrom = fromValue ?? departmentName(t, (existing.department_id as string | null) ?? null);
      changeTo = dept ? dept.name : toValue;
    } else if (changeType === "promotion") {
      if (!toValue) throw badRequest("promotion 变更需要提供 toValue（职位 ID 或职位名称）");
      const byId = get<{ id: string; title: string }>("SELECT id, title FROM positions WHERE tenant_id = ? AND id = ?", t, toValue);
      const pos = byId ?? get<{ id: string; title: string }>("SELECT id, title FROM positions WHERE tenant_id = ? AND title = ?", t, toValue);
      if (!pos) throw notFound(`职位不存在: ${toValue}`);
      nextPositionId = pos.id;
      changeFrom = fromValue ?? (existing.position_id
        ? get<{ title: string }>("SELECT title FROM positions WHERE tenant_id = ? AND id = ?", t, String(existing.position_id))?.title ?? null
        : null);
      changeTo = pos.title;
    } else if (changeType === "status_change") {
      if (!toValue) throw badRequest("status_change 变更需要提供 toValue");
      const allowed = EMPLOYEE_STATUSES as readonly string[];
      if (!allowed.includes(toValue)) throw badRequest(`toValue 必须是: ${EMPLOYEE_STATUSES.join(", ")}`);
      changeFrom = fromValue ?? String(existing.status);
      nextStatus = toValue;
      if (toValue === "terminated") nextTerminationDate = effectiveDate;
    } else {
      // termination
      changeFrom = fromValue ?? String(existing.status);
      changeTo = toValue ?? "terminated";
      nextStatus = "terminated";
      nextTerminationDate = effectiveDate;
    }

    withTransaction(() => {
      run(
        "UPDATE employees SET department_id = ?, position_id = ?, status = ?, termination_date = ?, updated_at = ? WHERE tenant_id = ? AND id = ?",
        nextDepartmentId, nextPositionId, nextStatus, nextTerminationDate, now, t, id,
      );
      run(
        `INSERT INTO employee_changes (id, tenant_id, employee_id, change_type, from_value, to_value, effective_date, reason, created_by, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        uuid(), t, id, changeType, changeFrom, changeTo, effectiveDate, reason, ctx.session!.email, now,
      );
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "HR_CHANGE_RECORDED",
      object: id, detail: `${changeType}: ${changeFrom ?? "-"} -> ${changeTo ?? "-"}`,
    });
    const row = loadEmployee(t, id)!;
    return {
      ok: true,
      employee: mapEmployee(row),
      changes: all<Record<string, unknown>>(
        "SELECT * FROM employee_changes WHERE tenant_id = ? AND employee_id = ? ORDER BY created_at DESC, id DESC", t, id,
      ).map(mapChange),
    };
  }, { perm: "read:all" });

  // --------------------------------------------------------- summary ---

  getRoute("/api/hr/summary", (ctx) => {
    requireHrAccess(ctx.session!, false);
    const t = ctx.session!.tenantId;
    const employees = all<{ status: string; department_id: string | null }>(
      "SELECT status, department_id FROM employees WHERE tenant_id = ?", t);
    const byStatus: Record<string, number> = {};
    const deptCounts = new Map<string, number>();
    let active = 0;
    for (const e of employees) {
      byStatus[e.status] = (byStatus[e.status] ?? 0) + 1;
      if (e.status !== "terminated") active += 1;
      const key = e.department_id ?? "__none__";
      deptCounts.set(key, (deptCounts.get(key) ?? 0) + 1);
    }
    const departments = all<{ id: string; code: string; name: string }>(
      "SELECT id, code, name FROM departments WHERE tenant_id = ? ORDER BY code", t);
    const byDepartment = departments.map((d) => ({
      departmentId: d.id, code: d.code, name: d.name, department: d.name, count: deptCounts.get(d.id) ?? 0,
    }));
    const unassigned = deptCounts.get("__none__") ?? 0;
    if (unassigned > 0) {
      byDepartment.push({ departmentId: "", code: "", name: "未分配部门", department: "未分配部门", count: unassigned });
    }

    return {
      total: employees.length,
      totalEmployees: employees.length,
      activeEmployees: active,
      byStatus,
      byDepartment,
      departments: departments.length,
      positions: get<{ n: number }>("SELECT COUNT(*) AS n FROM positions WHERE tenant_id = ?", t)?.n ?? 0,
    };
  }, { perm: "read:all" });
}
