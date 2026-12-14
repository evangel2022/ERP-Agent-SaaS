import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Building2, CircleAlert, Loader2, Lock, Plus, RefreshCw, ShieldAlert, UserPlus, Users,
  UserRound,
} from "lucide-react";
import { hrApi } from "../../lib/api";
import type { Department, Employee as ApiEmployee, HrSummary, Position } from "../../lib/api";
import { ApiError } from "../../lib/http";
import { Column, DataTable, Drawer, FilterBar, Modal, Tabs } from "../../components/ui/DataTable";
import { KpiCard } from "../../components/ui/Widgets";

// ---------------------------------------------------------------- helpers --

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "当前角色无权访问人事数据（需要 read:hr / write:hr 权限）";
    return e.message || "请求失败";
  }
  if (e instanceof Error) return e.message || "请求失败";
  return "未知错误";
}

function isForbidden(e: unknown): boolean {
  return e instanceof ApiError && e.status === 403;
}

const EMP_STATUS_LABEL: Record<string, string> = {
  active: "在职",
  probation: "试用期",
  leave: "休假/停职",
  terminated: "已离职",
};
const empStatusLabel = (s: string) => EMP_STATUS_LABEL[s] ?? s;

/** The server employee row carries `positionTitle` (alias of positionName) and
 *  a few extra columns that the hand-written `api.ts` type omits. */
type Employee = ApiEmployee & {
  positionTitle?: string | null;
  positionName?: string | null;
  departmentName?: string | null;
  createdAt?: string;
  updatedAt?: string;
};
type EmployeeChange = NonNullable<ApiEmployee["changes"]>[number] & { createdBy?: string };
type DepartmentView = Department & { employeeCount?: number; createdAt?: string };

function empBadgeTone(status: string): string {
  switch (status) {
    case "active": return "badge--success";
    case "probation": return "badge--info";
    case "leave": return "badge--warning";
    case "terminated": return "badge--neutral";
    default: return "badge--neutral";
  }
}

const CHANGE_TYPE_LABEL: Record<string, string> = {
  hire: "入职",
  transfer: "调岗",
  promotion: "晋升/职位调整",
  status_change: "状态变更",
  termination: "离职",
};
const changeLabel = (t: string) => CHANGE_TYPE_LABEL[t] ?? t;

// ---------------------------------------------------------------- hook -----

interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  reload: () => Promise<void>;
}

/** Minimal local fetch state: keeps the raw error so a 403 can be detected. */
function useAsync<T>(loader: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(loader, deps);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await Promise.resolve(load());
      setData(res ?? null);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, loading, error, reload };
}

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

// ---------------------------------------------------------------- states ---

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

// ======================================================================= HR ==

export function HrPage({
  onNotify,
  onAsk,
  tenantId,
}: {
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  onAsk?: (q: string) => void;
  tenantId?: string;
} = {}) {
  void tenantId;
  void onAsk;
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [tab, setTab] = useState("employees");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [deptId, setDeptId] = useState("");

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ employee: Employee; changes: EmployeeChange[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailForbidden, setDetailForbidden] = useState(false);

  const [busy, setBusy] = useState(false);

  // create employee
  const [empOpen, setEmpOpen] = useState(false);
  const [empNo, setEmpNo] = useState("");
  const [empName, setEmpName] = useState("");
  const [empEmail, setEmpEmail] = useState("");
  const [empPhone, setEmpPhone] = useState("");
  const [empDept, setEmpDept] = useState("");
  const [empPos, setEmpPos] = useState("");
  const [empHire, setEmpHire] = useState("");
  const [empStatusValue, setEmpStatusValue] = useState("active");
  const [empError, setEmpError] = useState("");

  // create department
  const [deptOpen, setDeptOpen] = useState(false);
  const [deptCode, setDeptCode] = useState("");
  const [deptName, setDeptName] = useState("");
  const [deptManager, setDeptManager] = useState("");
  const [deptError, setDeptError] = useState("");

  // create position
  const [posOpen, setPosOpen] = useState(false);
  const [posTitle, setPosTitle] = useState("");
  const [posGrade, setPosGrade] = useState("");
  const [posDept, setPosDept] = useState("");
  const [posError, setPosError] = useState("");

  // record change
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeType, setChangeType] = useState("transfer");
  const [changeTo, setChangeTo] = useState("");
  const [changeDate, setChangeDate] = useState("");
  const [changeReason, setChangeReason] = useState("");
  const [changeError, setChangeError] = useState("");

  const summary = useAsync<HrSummary>(() => hrApi.summary(), []);
  const employees = useAsync<{ employees: Employee[] }>(
    () => hrApi.employees() as Promise<{ employees: Employee[] }>,
    [],
  );
  const departments = useAsync<{ departments: DepartmentView[] }>(
    () => hrApi.departments() as Promise<{ departments: DepartmentView[] }>,
    [],
  );
  const positions = useAsync<{ positions: Position[] }>(() => hrApi.positions(), []);

  const forbidden =
    isForbidden(summary.error) ||
    isForbidden(employees.error) ||
    isForbidden(departments.error) ||
    isForbidden(positions.error);

  const reloadAll = useCallback(async () => {
    await Promise.all([summary.reload(), employees.reload(), departments.reload(), positions.reload()]);
  }, [summary, employees, departments, positions]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    setDetailForbidden(false);
    try {
      const res = await hrApi.employee(id) as unknown as { employee: Employee; changes?: EmployeeChange[] };
      setDetail({ employee: res.employee, changes: res.changes ?? res.employee.changes ?? [] });
    } catch (e) {
      if (isForbidden(e)) setDetailForbidden(true);
      setDetailError(errorMessage(e));
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openDetail = (id: string) => {
    setDetailId(id);
    setDetail(null);
    void loadDetail(id);
  };

  const allEmployees = employees.data?.employees ?? [];
  const deptList = departments.data?.departments ?? [];
  const posList = positions.data?.positions ?? [];

  const filtered = useMemo(
    () =>
      allEmployees.filter((e) => {
        if (status && e.status !== status) return false;
        if (deptId && e.departmentId !== deptId) return false;
        if (q) {
          const hay = `${e.employeeNo} ${e.name} ${e.email ?? ""} ${e.phone ?? ""} ${e.departmentName ?? ""} ${e.positionName ?? ""} ${e.positionTitle ?? ""}`.toLowerCase();
          if (!hay.includes(q.toLowerCase())) return false;
        }
        return true;
      }),
    [allEmployees, q, status, deptId],
  );

  const s = summary.data;
  const byStatus = s?.byStatus ?? {};
  const byDept = s?.byDepartment ?? [];

  // ------------------------------------------------------------ mutations --

  const submitEmployee = async () => {
    setEmpError("");
    if (!empNo.trim()) return setEmpError("请输入员工编号");
    if (!empName.trim()) return setEmpError("请输入姓名");
    if (empEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(empEmail.trim())) {
      return setEmpError("邮箱格式不正确");
    }
    setBusy(true);
    try {
      const res = await hrApi.createEmployee({
        employeeNo: empNo.trim(),
        name: empName.trim(),
        email: empEmail.trim() || undefined,
        phone: empPhone.trim() || undefined,
        departmentId: empDept || undefined,
        positionId: empPos || undefined,
        hireDate: empHire || undefined,
        status: empStatusValue || undefined,
      });
      notify(`已创建员工 ${res.employee.employeeNo} · ${res.employee.name}`, "success");
      setEmpOpen(false);
      setEmpNo("");
      setEmpName("");
      setEmpEmail("");
      setEmpPhone("");
      setEmpDept("");
      setEmpPos("");
      setEmpHire("");
      setEmpStatusValue("active");
      await reloadAll();
    } catch (e) {
      setEmpError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitDept = async () => {
    setDeptError("");
    if (!deptCode.trim()) return setDeptError("请输入部门代码");
    if (!deptName.trim()) return setDeptError("请输入部门名称");
    setBusy(true);
    try {
      const res = await hrApi.createDepartment({
        code: deptCode.trim(),
        name: deptName.trim(),
        managerName: deptManager.trim() || undefined,
      });
      notify(`已创建部门 ${res.department.code} · ${res.department.name}`, "success");
      setDeptOpen(false);
      setDeptCode("");
      setDeptName("");
      setDeptManager("");
      await reloadAll();
    } catch (e) {
      setDeptError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitPos = async () => {
    setPosError("");
    if (!posTitle.trim()) return setPosError("请输入职位名称");
    setBusy(true);
    try {
      const res = await hrApi.createPosition({
        title: posTitle.trim(),
        grade: posGrade.trim() || undefined,
        departmentId: posDept || undefined,
      });
      notify(`已创建职位 ${res.position.title}`, "success");
      setPosOpen(false);
      setPosTitle("");
      setPosGrade("");
      setPosDept("");
      await reloadAll();
    } catch (e) {
      setPosError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitChange = async () => {
    if (!detail) return;
    setChangeError("");
    if (changeType === "transfer" || changeType === "promotion" || changeType === "status_change") {
      if (!changeTo.trim()) return setChangeError("请填写变更后的值");
    }
    setBusy(true);
    try {
      await hrApi.changeEmployee(detail.employee.id, {
        changeType,
        toValue: changeTo.trim() || undefined,
        effectiveDate: changeDate || undefined,
        reason: changeReason.trim() || undefined,
      });
      notify(`已记录员工变更：${changeLabel(changeType)}`, "success");
      setChangeOpen(false);
      setChangeTo("");
      setChangeDate("");
      setChangeReason("");
      await reloadAll();
      await loadDetail(detail.employee.id);
    } catch (e) {
      setChangeError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------ columns ----

  const empCols: Column<Employee>[] = [
    { key: "employeeNo", header: "工号", sortValue: (r) => r.employeeNo, render: (r) => <span className="mono">{r.employeeNo}</span> },
    { key: "name", header: "姓名", sortValue: (r) => r.name, render: (r) => <span style={{ fontWeight: 500 }}>{r.name}</span> },
    { key: "departmentName", header: "部门", sortValue: (r) => r.departmentName ?? "", render: (r) => r.departmentName ?? "—" },
    { key: "positionName", header: "职位", sortValue: (r) => r.positionName ?? r.positionTitle ?? "", render: (r) => r.positionName ?? r.positionTitle ?? "—" },
    { key: "email", header: "邮箱", render: (r) => <span className="mono" style={{ fontSize: 11.5 }}>{r.email ?? "—"}</span> },
    { key: "phone", header: "电话", render: (r) => <span className="mono" style={{ fontSize: 11.5 }}>{r.phone ?? "—"}</span> },
    { key: "hireDate", header: "入职日期", sortValue: (r) => r.hireDate ?? "", render: (r) => <span className="mono">{r.hireDate ? r.hireDate.slice(0, 10) : "—"}</span> },
    {
      key: "status", header: "状态",
      sortValue: (r) => r.status,
      render: (r) => <span className={`badge ${empBadgeTone(r.status)}`}>{empStatusLabel(r.status)}</span>,
    },
  ];

  const deptCols: Column<DepartmentView>[] = [
    { key: "code", header: "部门代码", sortValue: (r) => r.code, render: (r) => <span className="mono">{r.code}</span> },
    { key: "name", header: "部门名称", sortValue: (r) => r.name },
    { key: "managerName", header: "负责人", render: (r) => r.managerName ?? "—" },
    {
      key: "employeeCount", header: "在职人数", align: "right", sortValue: (r) => r.employeeCount ?? 0,
      render: (r) => String(r.employeeCount ?? allEmployees.filter((e) => e.departmentId === r.id && e.status !== "terminated").length),
    },
  ];

  const posCols: Column<Position>[] = [
    { key: "title", header: "职位名称", sortValue: (r) => r.title },
    { key: "grade", header: "职级", render: (r) => r.grade ?? "—" },
    {
      key: "department", header: "所属部门",
      sortValue: (r) => r.departmentId ?? "",
      render: (r) => deptList.find((d) => d.id === r.departmentId)?.name ?? "—",
    },
  ];

  const detailEmp = detail?.employee ?? allEmployees.find((e) => e.id === detailId) ?? null;

  // 403 gate: honest, never fabricated data, page stays visible.
  if (forbidden) {
    return (
      <>
        <div className="page-head">
          <div>
            <h1 className="page-title">人力资源</h1>
            <p className="page-sub">组织架构、员工档案与员工变更记录 · 人事数据受角色权限保护</p>
          </div>
        </div>
        <section className="card">
          <div className="card__body">
            <div className="empty-block state-block" role="alert">
              <div className="empty-block__icon"><Lock size={20} /></div>
              <h3>无权限查看人事数据</h3>
              <p>
                当前账号的角色不具备人事数据权限。人事数据仅向以下角色开放：
                系统管理员（admin）、人事（hr）、Agent 操作员（agent_operator）。
                如需查看，请联系管理员调整角色。
              </p>
              <button className="btn btn--sm" onClick={() => void reloadAll()}>
                <RefreshCw size={12} /> 重新检查权限
              </button>
            </div>
          </div>
        </section>
        <div className="callout callout--info" style={{ marginTop: 14 }}>
          <ShieldAlert size={13} />
          <div>
            该限制由后端按角色强制校验（403），前端不会绕过或隐藏此提示。
            人事模块<b>不包含</b>工资、社保、银行账户等敏感薪酬字段（不在首版范围内）。
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">人力资源</h1>
          <p className="page-sub">组织架构、员工档案与员工变更记录 · 不含工资/社保等敏感薪酬字段</p>
        </div>
        <div className="page-actions">
          <button
            className="btn btn--sm"
            onClick={() => void reloadAll()}
            disabled={summary.loading || employees.loading || departments.loading || positions.loading}
          >
            <RefreshCw size={12} className={employees.loading && !employees.data ? "spin" : undefined} /> 刷新
          </button>
          <button className="btn" onClick={() => { setDeptError(""); setDeptOpen(true); }}>
            <Building2 size={13} /> 新建部门
          </button>
          <button className="btn" onClick={() => { setPosError(""); setPosOpen(true); }}>
            <UserRound size={13} /> 新建职位
          </button>
          <button className="btn btn--primary" onClick={() => { setEmpError(""); setEmpOpen(true); }}>
            <UserPlus size={13} /> 新增员工
          </button>
        </div>
      </div>
      {noticeNode}

      <StateBlock
        loading={summary.loading && !summary.data}
        error={summary.error ? errorMessage(summary.error) : null}
        onRetry={() => void reloadAll()}
      >
        <div className="kpi-grid">
          <KpiCard label="员工总数" value={String(s?.total ?? allEmployees.length)} icon={<Users size={13} />} hint={`在职 ${byStatus.active ?? 0} · 试用 ${byStatus.probation ?? 0}`} />
          <KpiCard label="在职员工" value={String(byStatus.active ?? 0)} icon={<Users size={13} />} hint={`休假/停职 ${byStatus.leave ?? 0}`} />
          <KpiCard label="已离职" value={String(byStatus.terminated ?? 0)} icon={<Users size={13} />} hint="不可恢复，仅作历史记录" />
          <KpiCard label="部门 / 职位" value={`${deptList.length} / ${posList.length}`} icon={<Building2 size={13} />} hint="组织架构规模" />
        </div>
      </StateBlock>

      <div style={{ marginTop: 16 }}>
        <Tabs
          tabs={[
            { id: "employees", label: "员工档案", count: allEmployees.length },
            { id: "departments", label: "部门", count: deptList.length },
            { id: "positions", label: "职位", count: posList.length },
            { id: "org", label: "组织分布" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {tab === "employees" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <FilterBar
              query={q}
              onQuery={setQ}
              placeholder="搜索工号、姓名、部门、职位…"
              values={{ status, department: deptId }}
              onFilterChange={(id, v) => {
                if (id === "status") setStatus(v);
                if (id === "department") setDeptId(v);
              }}
              filters={[
                {
                  id: "status", label: "状态",
                  options: [
                    { value: "active", label: "在职" },
                    { value: "probation", label: "试用期" },
                    { value: "leave", label: "休假/停职" },
                    { value: "terminated", label: "已离职" },
                  ],
                },
                {
                  id: "department", label: "部门",
                  options: deptList.map((d) => ({ value: d.id, label: d.name })),
                },
              ]}
              actions={
                <button className="btn btn--primary btn--sm" onClick={() => { setEmpError(""); setEmpOpen(true); }}>
                  <Plus size={12} /> 新增员工
                </button>
              }
            />
            <StateBlock
              loading={employees.loading && !employees.data}
              error={employees.error ? errorMessage(employees.error) : null}
              onRetry={() => void employees.reload()}
            >
              <DataTable
                columns={empCols}
                rows={filtered}
                getKey={(r) => r.id}
                onRowClick={(r) => openDetail(r.id)}
                emptyText={q || status || deptId ? "没有符合条件的员工" : "还没有员工档案，点击“新增员工”录入第一位员工"}
              />
            </StateBlock>
          </div>
        </section>
      ) : null}

      {tab === "departments" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <StateBlock
              loading={departments.loading && !departments.data}
              error={departments.error ? errorMessage(departments.error) : null}
              onRetry={() => void departments.reload()}
            >
              <DataTable
                columns={deptCols}
                rows={deptList as DepartmentView[]}
                getKey={(r) => r.id}
                emptyText="还没有部门，点击“新建部门”创建组织架构"
              />
            </StateBlock>
          </div>
        </section>
      ) : null}

      {tab === "positions" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <StateBlock
              loading={positions.loading && !positions.data}
              error={positions.error ? errorMessage(positions.error) : null}
              onRetry={() => void positions.reload()}
            >
              <DataTable
                columns={posCols}
                rows={posList}
                getKey={(r) => r.id}
                emptyText="还没有职位，点击“新建职位”创建岗位"
              />
            </StateBlock>
          </div>
        </section>
      ) : null}

      {tab === "org" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__head">
            <div>
              <h2 className="card__title">按部门的人员分布</h2>
              <p className="card__sub">来自员工档案汇总（含已离职员工）</p>
            </div>
          </div>
          <div className="card__body">
            {summary.loading && !summary.data ? (
              <LoadingBlock />
            ) : byDept.length === 0 ? (
              <div className="empty-inline">暂无部门分布数据</div>
            ) : (
              byDept.map((d) => {
                const max = Math.max(...byDept.map((x) => x.count), 1);
                const pct = (d.count / max) * 100;
                return (
                  <div className="metric-row" key={d.department}>
                    <div className="metric-row__top">
                      <span>{d.department}</span>
                      <span className="mono">{d.count} 人</span>
                    </div>
                    <div className="progress" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                      <div className="progress__fill progress__fill--accent" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      ) : null}

      <div className="callout callout--info" style={{ marginTop: 14 }}>
        <ShieldAlert size={13} />
        <div>
          人事数据为敏感数据：读取需要 <span className="mono">read:hr</span>，写入需要 <span className="mono">write:hr</span>；
          无权限角色访问接口会收到 403。本模块不存储工资、社保、银行账户等薪酬字段。
        </div>
      </div>

      {/* ------------------------------------------------ employee drawer -- */}
      <Drawer
        open={Boolean(detailId)}
        title={detailEmp ? `员工 ${detailEmp.name}` : "员工档案"}
        subtitle={detailEmp ? `${detailEmp.employeeNo} · ${detailEmp.departmentName ?? "未分部门"}` : ""}
        width={560}
        onClose={() => setDetailId(null)}
        footer={
          detailEmp && !detailForbidden ? (
            <>
              <button className="btn" onClick={() => setDetailId(null)}>关闭</button>
              <button className="btn btn--primary" onClick={() => { setChangeError(""); setChangeOpen(true); }}>
                <UserRound size={12} /> 记录变更
              </button>
            </>
          ) : (
            <button className="btn" onClick={() => setDetailId(null)}>关闭</button>
          )
        }
      >
        {detailForbidden ? (
          <div className="empty-block state-block" role="alert">
            <div className="empty-block__icon"><Lock size={20} /></div>
            <h3>无权限查看该员工档案</h3>
            <p>当前角色无权读取人事数据。</p>
          </div>
        ) : detailLoading && !detail ? (
          <LoadingBlock text="正在加载员工档案…" />
        ) : detailError && !detail ? (
          <ErrorBlock message={detailError} onRetry={() => detailId && void loadDetail(detailId)} />
        ) : detail ? (
          <div className="stack" style={{ gap: 14 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className={`badge ${empBadgeTone(detail.employee.status)}`}>{empStatusLabel(detail.employee.status)}</span>
              <span className="muted mono" style={{ fontSize: 11 }}>{detail.employee.employeeNo}</span>
            </div>
            <dl className="kv">
              <dt>姓名</dt><dd>{detail.employee.name}</dd>
              <dt>邮箱</dt><dd className="mono" style={{ fontSize: 11.5 }}>{detail.employee.email ?? "—"}</dd>
              <dt>电话</dt><dd className="mono" style={{ fontSize: 11.5 }}>{detail.employee.phone ?? "—"}</dd>
              <dt>部门</dt><dd>{detail.employee.departmentName ?? "—"}</dd>
              <dt>职位</dt><dd>{detail.employee.positionName ?? detail.employee.positionTitle ?? "—"}</dd>
              <dt>入职日期</dt><dd className="mono">{detail.employee.hireDate ? detail.employee.hireDate.slice(0, 10) : "—"}</dd>
              <dt>离职日期</dt>
              <dd className="mono">{detail.employee.terminationDate ? detail.employee.terminationDate.slice(0, 10) : "—"}</dd>
            </dl>

            <div>
              <h2 className="card__title" style={{ marginBottom: 8 }}>变更记录 · {detail.changes.length} 条</h2>
              {detail.changes.length === 0 ? (
                <div className="empty-inline">暂无变更记录</div>
              ) : (
                <div className="dt__scroll">
                  <table className="dt__table">
                    <thead>
                      <tr><th>类型</th><th>变更前</th><th>变更后</th><th>生效日期</th><th>原因</th></tr>
                    </thead>
                    <tbody>
                      {detail.changes.map((c) => (
                        <tr key={c.id}>
                          <td><span className="badge badge--neutral">{changeLabel(c.changeType)}</span></td>
                          <td>{c.fromValue ?? "—"}</td>
                          <td>{c.toValue ?? "—"}</td>
                          <td className="mono" style={{ fontSize: 11 }}>{c.effectiveDate ? c.effectiveDate.slice(0, 10) : "—"}</td>
                          <td className="muted">{c.reason ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Drawer>

      {/* ------------------------------------------- record change modal -- */}
      <Modal
        open={changeOpen}
        title={detailEmp ? `记录员工变更 · ${detailEmp.name}` : "记录员工变更"}
        onClose={() => { if (!busy) setChangeOpen(false); }}
        footer={
          <>
            <button className="btn" onClick={() => setChangeOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitChange()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 保存变更
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">变更类型</span>
            <select className="input" value={changeType} onChange={(e) => { setChangeType(e.target.value); setChangeTo(""); }} aria-label="变更类型">
              <option value="transfer">调岗（转移到新部门）</option>
              <option value="promotion">晋升/职位调整（新职位）</option>
              <option value="status_change">状态变更</option>
              <option value="termination">离职</option>
            </select>
          </label>
          {changeType === "transfer" ? (
            <label className="field">
              <span className="field__label">目标部门</span>
              <select className="input" value={changeTo} onChange={(e) => setChangeTo(e.target.value)} aria-label="目标部门">
                <option value="">请选择部门…</option>
                {deptList.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          {changeType === "promotion" ? (
            <label className="field">
              <span className="field__label">目标职位</span>
              <select className="input" value={changeTo} onChange={(e) => setChangeTo(e.target.value)} aria-label="目标职位">
                <option value="">请选择职位…</option>
                {posList.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}{p.grade ? ` · ${p.grade}` : ""}</option>
                ))}
              </select>
            </label>
          ) : null}
          {changeType === "status_change" ? (
            <label className="field">
              <span className="field__label">变更为</span>
              <select className="input" value={changeTo} onChange={(e) => setChangeTo(e.target.value)} aria-label="变更后状态">
                <option value="">请选择状态…</option>
                <option value="active">在职</option>
                <option value="probation">试用期</option>
                <option value="leave">休假/停职</option>
                <option value="terminated">已离职</option>
              </select>
            </label>
          ) : null}
          <label className="field">
            <span className="field__label">生效日期（可选，默认今天）</span>
            <input className="input" type="date" value={changeDate} onChange={(e) => setChangeDate(e.target.value)} aria-label="生效日期" />
          </label>
          <label className="field">
            <span className="field__label">原因（可选）</span>
            <input className="input" value={changeReason} onChange={(e) => setChangeReason(e.target.value)} aria-label="变更原因" placeholder="例如 组织调整" />
          </label>
          <div className="callout callout--info">
            <Users size={13} />
            <div>变更会同时写入员工档案与变更台账，并写入审计日志。</div>
          </div>
          {changeError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{changeError}</div></div> : null}
        </div>
      </Modal>

      {/* ------------------------------------------------ create employee -- */}
      <Modal
        open={empOpen}
        title="新增员工"
        onClose={() => { if (!busy) setEmpOpen(false); }}
        footer={
          <>
            <button className="btn" onClick={() => setEmpOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitEmployee()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建员工
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">员工编号</span>
              <input className="input" value={empNo} onChange={(e) => setEmpNo(e.target.value)} aria-label="员工编号" placeholder="例如 E-1001" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">姓名</span>
              <input className="input" value={empName} onChange={(e) => setEmpName(e.target.value)} aria-label="姓名" placeholder="例如 李明" />
            </label>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">邮箱（可选）</span>
              <input className="input" type="email" value={empEmail} onChange={(e) => setEmpEmail(e.target.value)} aria-label="邮箱" placeholder="name@company.com" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">电话（可选）</span>
              <input className="input" value={empPhone} onChange={(e) => setEmpPhone(e.target.value)} aria-label="电话" placeholder="例如 13800000000" />
            </label>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">部门（可选）</span>
              <select className="input" value={empDept} onChange={(e) => setEmpDept(e.target.value)} aria-label="部门">
                <option value="">未分配部门</option>
                {deptList.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">职位（可选）</span>
              <select className="input" value={empPos} onChange={(e) => setEmpPos(e.target.value)} aria-label="职位">
                <option value="">未分配职位</option>
                {posList.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}{p.grade ? ` · ${p.grade}` : ""}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">入职日期（可选，默认今天）</span>
              <input className="input" type="date" value={empHire} onChange={(e) => setEmpHire(e.target.value)} aria-label="入职日期" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">状态</span>
              <select className="input" value={empStatusValue} onChange={(e) => setEmpStatusValue(e.target.value)} aria-label="状态">
                <option value="active">在职</option>
                <option value="probation">试用期</option>
                <option value="leave">休假/停职</option>
                <option value="terminated">已离职</option>
              </select>
            </label>
          </div>
          {empError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{empError}</div></div> : null}
        </div>
      </Modal>

      {/* ------------------------------------------------ create dept ----- */}
      <Modal
        open={deptOpen}
        title="新建部门"
        onClose={() => { if (!busy) setDeptOpen(false); }}
        footer={
          <>
            <button className="btn" onClick={() => setDeptOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitDept()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建部门
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">部门代码</span>
            <input className="input" value={deptCode} onChange={(e) => setDeptCode(e.target.value)} aria-label="部门代码" placeholder="例如 D-01" />
          </label>
          <label className="field">
            <span className="field__label">部门名称</span>
            <input className="input" value={deptName} onChange={(e) => setDeptName(e.target.value)} aria-label="部门名称" placeholder="例如 研发中心" />
          </label>
          <label className="field">
            <span className="field__label">负责人（可选）</span>
            <input className="input" value={deptManager} onChange={(e) => setDeptManager(e.target.value)} aria-label="负责人" placeholder="例如 王强" />
          </label>
          {deptError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{deptError}</div></div> : null}
        </div>
      </Modal>

      {/* ------------------------------------------------ create position - */}
      <Modal
        open={posOpen}
        title="新建职位"
        onClose={() => { if (!busy) setPosOpen(false); }}
        footer={
          <>
            <button className="btn" onClick={() => setPosOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitPos()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建职位
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">职位名称</span>
            <input className="input" value={posTitle} onChange={(e) => setPosTitle(e.target.value)} aria-label="职位名称" placeholder="例如 高级工程师" />
          </label>
          <label className="field">
            <span className="field__label">职级（可选）</span>
            <input className="input" value={posGrade} onChange={(e) => setPosGrade(e.target.value)} aria-label="职级" placeholder="例如 P6" />
          </label>
          <label className="field">
            <span className="field__label">所属部门（可选）</span>
            <select className="input" value={posDept} onChange={(e) => setPosDept(e.target.value)} aria-label="所属部门">
              <option value="">不指定</option>
              {deptList.map((d) => (
                <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
              ))}
            </select>
          </label>
          {posError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{posError}</div></div> : null}
        </div>
      </Modal>
    </>
  );
}
