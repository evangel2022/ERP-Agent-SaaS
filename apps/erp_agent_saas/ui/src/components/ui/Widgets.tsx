import type { ReactNode } from "react";
import type { RiskClass } from "../../lib/viewTypes";

// ------------------------------------------------------------- StatusBadge --

type Tone = "neutral" | "success" | "warning" | "danger" | "info";

const STATUS_MAP: Record<string, { label: string; tone: Tone }> = {
  // generic business
  active: { label: "启用", tone: "success" },
  invited: { label: "已邀请", tone: "info" },
  disabled: { label: "已停用", tone: "neutral" },
  "at-risk": { label: "风险", tone: "danger" },
  new: { label: "新客户", tone: "info" },
  watch: { label: "观察", tone: "warning" },
  blocked: { label: "已阻断", tone: "danger" },
  // documents
  draft: { label: "草稿", tone: "neutral" },
  open: { label: "未结", tone: "info" },
  paid: { label: "已收款", tone: "success" },
  overdue: { label: "逾期", tone: "danger" },
  partial: { label: "部分收款", tone: "warning" },
  confirmed: { label: "已确认", tone: "info" },
  fulfilled: { label: "已履行", tone: "success" },
  invoiced: { label: "已开票", tone: "success" },
  cancelled: { label: "已取消", tone: "neutral" },
  submitted: { label: "已提交", tone: "info" },
  received: { label: "已收货", tone: "success" },
  planned: { label: "已计划", tone: "neutral" },
  in_progress: { label: "进行中", tone: "info" },
  completed: { label: "已完成", tone: "success" },
  discontinued: { label: "已停产", tone: "neutral" },
  // approvals
  pending: { label: "待审批", tone: "warning" },
  approved: { label: "已批准", tone: "success" },
  rejected: { label: "已驳回", tone: "danger" },
  // agent runs
  queued: { label: "排队中", tone: "neutral" },
  running: { label: "运行中", tone: "info" },
  waiting_input: { label: "等待输入", tone: "warning" },
  waiting_approval: { label: "等待审批", tone: "warning" },
  failed: { label: "失败", tone: "danger" },
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const s = STATUS_MAP[status] ?? { label: status, tone: "neutral" as const };
  return (
    <span className={`badge badge--${s.tone}`}>
      <span className="badge__dot" />
      {label ?? s.label}
    </span>
  );
}

// ---------------------------------------------------------------- RiskBadge --

const RISK_META: Record<RiskClass, { tone: "neutral" | "info" | "warning" | "danger"; text: string }> = {
  R0: { tone: "neutral", text: "R0 · 只读" },
  R1: { tone: "info", text: "R1 · 低风险" },
  R2: { tone: "warning", text: "R2 · 承诺类" },
  R3: { tone: "danger", text: "R3 · 财务/不可逆" },
};

export function RiskBadge({ risk, compact }: { risk: RiskClass; compact?: boolean }) {
  const m = RISK_META[risk];
  return (
    <span className={`badge badge--${m.tone}`} title={RISK_META[risk].text}>
      {compact ? risk : m.text}
    </span>
  );
}

// ---------------------------------------------------------------- AiBadge ----

export function DemoBadge({ text = "演示数据" }: { text?: string }) {
  return (
    <span className="demo-chip" title="该区域使用合成演示数据，未连接真实 ERP">
      {text}
    </span>
  );
}

export function PendingBadge({ text = "待接入" }: { text?: string }) {
  return (
    <span className="badge badge--neutral" title="该模块后端尚未接入">
      {text}
    </span>
  );
}

// ------------------------------------------------------------ KpiCard -------

export function KpiCard({
  label,
  value,
  delta,
  hint,
  icon,
  tone,
}: {
  label: string;
  value: string;
  delta?: number;
  hint?: string;
  icon?: ReactNode;
  tone?: "default" | "warning" | "danger";
}) {
  const dir = delta === undefined ? null : delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  return (
    <div className={`card kpi kpi--${tone ?? "default"}`}>
      <div className="kpi__head">
        <span className="kpi__label">
          {icon}
          {label}
        </span>
        {dir ? (
          <span className={`kpi__delta kpi__delta--${dir}`}>
            {dir === "up" ? "▲" : dir === "down" ? "▼" : "—"} {Math.abs(delta!).toFixed(1)}%
          </span>
        ) : null}
      </div>
      <div className="kpi__value">{value}</div>
      {hint ? <div className="kpi__hint">{hint}</div> : null}
    </div>
  );
}

// ------------------------------------------------------------ Breadcrumbs ---

export function Breadcrumbs({ items }: { items: { label: string; onClick?: () => void }[] }) {
  return (
    <nav className="crumbs" aria-label="面包屑">
      {items.map((it, i) => (
        <span key={it.label} className="crumbs__item">
          {i > 0 ? <span className="crumbs__sep">/</span> : null}
          {it.onClick ? (
            <button className="crumbs__link" onClick={it.onClick}>
              {it.label}
            </button>
          ) : (
            <span className="crumbs__current" aria-current="page">
              {it.label}
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}

// ------------------------------------------------------- ActivityTimeline ---

export function ActivityTimeline({
  items,
}: {
  items: { ts: string; actor: string; text: string; kind?: "human" | "agent" | "system" }[];
}) {
  return (
    <ul className="timeline">
      {items.map((it, i) => (
        <li className="timeline__item" key={`${it.ts}-${i}`}>
          <span className={`timeline__dot timeline__dot--${it.kind ?? "system"}`} />
          <div className="timeline__body">
            <div className="timeline__top">
              <span className="timeline__actor">{it.actor}</span>
              <span className="timeline__ts">{it.ts}</span>
            </div>
            <div className="timeline__text">{it.text}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------- ChartContainer --

export function BarPairChart({
  data,
  labels,
}: {
  data: { label: string; a: number; b: number }[];
  labels: [string, string];
}) {
  const max = Math.max(...data.flatMap((d) => [d.a, d.b]), 1);
  return (
    <div>
      <div className="barchart" role="img" aria-label={`${labels[0]} 与 ${labels[1]} 对比`}>
        {data.map((d) => (
          <div className="barchart__group" key={d.label}>
            <div className="barchart__bars">
              <div className="barchart__bar barchart__bar--a" style={{ height: `${(d.a / max) * 100}%` }} title={`${labels[0]} ${d.a}`} />
              <div className="barchart__bar barchart__bar--b" style={{ height: `${(d.b / max) * 100}%` }} title={`${labels[1]} ${d.b}`} />
            </div>
            <span className="barchart__label">{d.label}</span>
          </div>
        ))}
      </div>
      <div className="legend">
        <span className="legend__item"><span className="legend__swatch legend__swatch--a" />{labels[0]}</span>
        <span className="legend__item"><span className="legend__swatch legend__swatch--b" />{labels[1]}</span>
      </div>
    </div>
  );
}

export function SparkLine({ values, tone = "accent" }: { values: number[]; tone?: "accent" | "danger" }) {
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * 100},${100 - ((v - min) / range) * 100}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="spark">
      <polyline points={pts} fill="none" stroke={`var(--${tone === "danger" ? "danger" : "accent"})`} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

