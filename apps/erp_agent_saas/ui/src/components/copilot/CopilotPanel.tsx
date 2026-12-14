import { useEffect, useRef } from "react";
import {
  ArrowRight, Bot, Check, Copy, CornerDownLeft, History, Info, Maximize2, Minimize2,
  Plus, ShieldAlert, Sparkles, Trash2, X, Zap,
} from "lucide-react";
import { SCENARIOS } from "../../lib/copilot";
import type { CopilotAnswer, CopilotContext, ProposedAction } from "../../lib/copilot";
import { RiskBadge } from "../ui/Widgets";
import { Modal } from "../ui/DataTable";
import type { CopilotPanelState } from "../../hooks/useCopilotPanelState";

export interface CopilotMessage {
  id: number;
  role: "user" | "assistant";
  text?: string;
  answer?: CopilotAnswer;
  streaming?: boolean;
}

export interface CopilotSession {
  id: number;
  title: string;
  messages: CopilotMessage[];
}

export interface HandoffRequest {
  runTitle: string;
  goal: string;
}

// ------------------------------------------------------------ result blocks --

function BlockView({ block }: { block: CopilotAnswer["blocks"][number] }) {
  if (block.kind === "kpi" && block.metrics) {
    return (
      <div className="cp-kpi">
        {block.metrics.map((m) => (
          <div className="cp-kpi__cell" key={m.label}>
            <div className="cp-kpi__label">{m.label}</div>
            <div className="cp-kpi__value">{m.value}</div>
            {typeof m.delta === "number" ? (
              <div className="cp-kpi__delta" style={{ color: m.delta >= 0 ? "var(--success)" : "var(--danger)" }}>
                {m.delta >= 0 ? "▲" : "▼"} {Math.abs(m.delta).toFixed(1)}%
              </div>
            ) : null}
          </div>
        ))}
      </div>
    );
  }
  if (block.kind === "table" && block.columns && block.rows) {
    return (
      <div className="cp-table-wrap">
        {block.title ? <div className="cp-block__title">{block.title}</div> : null}
        <table className="cp-table">
          <thead>
            <tr>{block.columns.map((c) => <th key={c}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {block.rows.map((r, i) => (
              <tr key={i}>{r.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.kind === "list" && block.items) {
    return (
      <div>
        {block.title ? <div className="cp-block__title">{block.title}</div> : null}
        <ul className="cp-list">
          {block.items.map((it, i) => (
            <li key={i} className="cp-list__item">
              <span className={`cp-list__dot cp-list__dot--${it.tone ?? "neutral"}`} />
              <span>{it.text}</span>
              {it.meta ? <span className="cp-list__meta">{it.meta}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (block.kind === "callout") {
    return (
      <div className={`cp-callout cp-callout--${block.tone ?? "info"}`}>
        <Info size={13} style={{ flex: "0 0 auto", marginTop: 1 }} />
        <span>{block.text}</span>
      </div>
    );
  }
  return <p className="cp-text">{block.text}</p>;
}

// --------------------------------------------------------- action proposal --

function ActionCard({
  action,
  onReview,
  reviewed,
}: {
  action: ProposedAction;
  onReview: (a: ProposedAction) => void;
  reviewed: boolean;
}) {
  return (
    <div className={`cp-action${reviewed ? " cp-action--done" : ""}`}>
      <div className="cp-action__head">
        {reviewed ? <Check size={13} style={{ color: "var(--success)" }} /> : <Zap size={13} style={{ color: "var(--warning)" }} />}
        <span className="cp-action__title">{action.title}</span>
        <RiskBadge risk={action.risk} compact />
      </div>
      <div className="cp-action__meta mono">{action.toolName}</div>
      <div className="cp-action__facts">
        {action.params.map((p) => (
          <div key={p.label}>
            <span className="cp-action__plabel">{p.label}</span>
            <span className="cp-action__pvalue">{p.value}</span>
          </div>
        ))}
      </div>
      <div className="cp-action__foot">
        <span className="muted" style={{ fontSize: 11 }}>
          {action.requiresApproval ? "需要人工审批" : "低风险"} · {action.reversible ? "可回滚" : "不可逆"}
        </span>
        <button className="btn btn--sm btn--primary" onClick={() => onReview(action)} disabled={reviewed}>
          {reviewed ? "已确认（演示）" : "查看并确认"}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------- confirmation --

function ActionConfirm({
  action,
  onCancel,
  onConfirm,
}: {
  action: ProposedAction;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open
      title="确认建议操作"
      onClose={onCancel}
      tone={action.risk === "R3" ? "danger" : action.risk === "R2" ? "warning" : "info"}
      footer={
        <>
          <button className="btn" onClick={onCancel}>取消</button>
          <button className="btn btn--primary" onClick={onConfirm}>确认（演示）</button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 8 }}>
          <RiskBadge risk={action.risk} />
          {action.requiresApproval ? <span className="badge badge--warning">需要审批</span> : null}
          <span className="badge badge--neutral">{action.reversible ? "可回滚" : "不可逆"}</span>
        </div>
        <div>
          <div className="cp-block__title">拟执行动作</div>
          <div className="mono" style={{ fontSize: 12.5 }}>{action.toolName}</div>
        </div>
        <div>
          <div className="cp-block__title">目标对象</div>
          <div style={{ fontSize: 12.5 }}>{action.target}</div>
        </div>
        <div>
          <div className="cp-block__title">参数摘要</div>
          <div className="confirm-params">
            {action.params.map((p) => (
              <div key={p.label} className="confirm-params__row">
                <span className="muted">{p.label}</span>
                <span>{p.value}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="cp-callout cp-callout--warning">
          <Info size={13} />
          <span>
            确认后该动作将由后端按策略执行并写入审计日志；参数摘要变化后原审批自动失效。
            接入后，审批将绑定上述参数摘要（args digest），参数变化后原审批自动失效。
          </span>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ panel ---

export function CopilotPanel({
  open,
  expanded,
  panelState,
  onClose,
  onToggleExpand,
  context,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewSession,
  onClearSessions,
  onSend,
  onNotice,
}: {
  open: boolean;
  expanded: boolean;
  /** Panel UI state owned by the app shell so it survives close/open. */
  panelState: CopilotPanelState;
  onClose: () => void;
  onToggleExpand: () => void;
  context: CopilotContext;
  sessions: CopilotSession[];
  activeSessionId: number;
  onSelectSession: (id: number) => void;
  onNewSession: () => void;
  onClearSessions: () => void;
  onSend: (text: string) => void;
  onNotice: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
}) {
  const { draft, setDraft, reviewed, markReviewed, scrollTop, setScrollTop,
          showHistory, setShowHistory, reviewTarget, setReviewTarget } = panelState;
  const bodyRef = useRef<HTMLDivElement>(null);

  const session = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  const messageCount = session?.messages.length ?? 0;
  const lastCount = useRef(messageCount);

  /* UI 2.2, stage D: the panel stays MOUNTED while closed (`hidden` attribute),
     so the composer draft, reviewed actions and history drawer survive. The only
     work the effects do when hidden is skipped, so nothing runs needlessly. */
  useEffect(() => {
    if (!open || !bodyRef.current) return;
    // New messages pin to the bottom; reopening restores the previous scroll.
    if (messageCount > lastCount.current) {
      bodyRef.current.scrollTo({ top: bodyRef.current.scrollHeight, behavior: "smooth" });
    } else {
      bodyRef.current.scrollTop = scrollTop;
    }
    lastCount.current = messageCount;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageCount, open]);

  const submit = () => {
    if (!draft.trim()) return;
    onSend(draft.trim());
    setDraft("");
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotice("已复制到剪贴板", "success");
    } catch {
      onNotice("复制失败：浏览器未授权剪贴板访问", "warning");
    }
  };

  return (
    <>
      <aside
        className={`copilot${expanded ? " copilot--expanded" : ""}`}
        aria-label="Enterprise Copilot"
        /* UI 2.2: stay mounted while closed so the conversation, draft, reviewed
           actions and scroll survive; `hidden` removes it from layout AND a11y tree. */
        hidden={!open}
        onTransitionEnd={() => {
          if (open && bodyRef.current) setScrollTop(bodyRef.current.scrollTop);
        }}
      >
        <header className="copilot__head">
          <div className="copilot__brand">
            <span className="copilot__avatar"><Sparkles size={14} /></span>
            <div>
              <div className="copilot__title">Enterprise Copilot</div>
              <div className="copilot__sub">AI 助手 · 规则型分析</div>
            </div>
          </div>
          <div className="copilot__head-actions">
            <button className="icon-button" onClick={() => setShowHistory(!showHistory)} title="会话列表" aria-label="会话列表">
              <History size={15} />
            </button>
            <button className="icon-button" onClick={onNewSession} title="新建会话" aria-label="新建会话">
              <Plus size={15} />
            </button>
            <button className="icon-button" onClick={onToggleExpand} title={expanded ? "恢复侧栏" : "展开为全屏"} aria-label="展开或收起">
              {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button className="icon-button" onClick={onClose} title="关闭" aria-label="关闭 Copilot">
              <X size={15} />
            </button>
          </div>
        </header>

        {showHistory ? (
          <div className="copilot__history">
            <div className="copilot__history-head">
              <span>会话（{sessions.length}）</span>
              <button className="cp-mini" onClick={onClearSessions}>
                <Trash2 size={11} /> 清空
              </button>
            </div>
            {sessions.map((s) => (
              <button
                key={s.id}
                className={`cp-session${s.id === activeSessionId ? " cp-session--active" : ""}`}
                onClick={() => {
                  onSelectSession(s.id);
                  setShowHistory(false);
                }}
              >
                <span>{s.title}</span>
                <span className="muted" style={{ fontSize: 10.5 }}>{s.messages.length} 条</span>
              </button>
            ))}
          </div>
        ) : null}

        <div className="copilot__context">
          <div className="cp-ctx__row">
            <span className="cp-ctx__label">当前模块</span>
            <span>{context.page}</span>
          </div>
          <div className="cp-ctx__row">
            <span className="cp-ctx__label">租户</span>
            <span>{context.tenant}</span>
          </div>
          {context.selection ? (
            <div className="cp-ctx__row">
              <span className="cp-ctx__label">选中对象</span>
              <span className="cp-ctx__sel">{context.selection}</span>
            </div>
          ) : null}
          <div className="cp-ctx__row">
            <span className="cp-ctx__label">我的身份</span>
            <span>{context.role}</span>
          </div>
        </div>

        <div className="copilot__body" ref={bodyRef} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
          {session.messages.length === 0 ? (
            <div className="cp-empty">
              <div className="cp-empty__icon"><Sparkles size={20} /></div>
              <h3 className="cp-empty__title">向 Copilot 提问</h3>
              <p className="cp-empty__desc">
                我可以在当前租户范围内分析经营数据、解释变化、整理跟进清单，并为高风险操作准备受控的执行建议。
              </p>
              <div className="cp-purposes">
                {SCENARIOS.map((s) => (
                  <button key={s.id} className="cp-purpose" onClick={() => onSend(s.prompt)}>
                    <Sparkles size={12} />
                    <span>{s.prompt}</span>
                  </button>
                ))}
              </div>
              <div className="cp-callout cp-callout--warning" style={{ marginTop: 14 }}>
                <Info size={13} />
                <span>规则型分析引擎：回答基于当前租户的真实数据计算，未调用大语言模型（LLM 未配置）。</span>
              </div>
            </div>
          ) : (
            session.messages.map((m) => (
              <div key={m.id} className={`cp-msg cp-msg--${m.role}`}>
                <div className={`cp-msg__avatar cp-msg__avatar--${m.role}`}>
                  {m.role === "user" ? <span>我</span> : <Sparkles size={13} />}
                </div>
                <div className="cp-msg__content">
                  {m.role === "user" ? (
                    <div className="cp-user-bubble">{m.text}</div>
                  ) : m.streaming ? (
                    <div className="cp-typing">
                      <span /><span /><span />
                      <em>正在基于当前上下文生成…</em>
                    </div>
                  ) : m.answer ? (
                    <>
                      <p className="cp-summary">{m.answer.summary}</p>
                      {m.answer.blocks.map((b, i) => (
                        <BlockView block={b} key={i} />
                      ))}
                      {m.answer.actions.length > 0 ? (
                        <div className="cp-actions">
                          <div className="cp-block__title">
                            <ShieldAlert size={12} /> 建议操作（需您确认，未执行）
                          </div>
                          {m.answer.actions.map((a) => (
                            <ActionCard
                              key={a.id}
                              action={a}
                              onReview={setReviewTarget}
                              reviewed={reviewed.has(a.id)}
                            />
                          ))}
                        </div>
                      ) : null}
                      {m.answer.mode === "rule-based" && m.answer.followUps?.length ? (
                        <button
                          className="cp-handoff"
                          onClick={() => onSend(m.answer!.followUps[0])}
                        >
                          <Bot size={13} />
                          继续追问：{m.answer.followUps[0]}
                          <ArrowRight size={13} style={{ marginLeft: "auto" }} />
                        </button>
                      ) : null}
                      <div className="cp-evidence">
                        <div><span className="cp-evidence__label">数据来源</span>{m.answer.evidence.source}</div>
                        <div><span className="cp-evidence__label">统计范围</span>{m.answer.evidence.scope}</div>
                        <div><span className="cp-evidence__label">计算方法</span>{m.answer.evidence.method}</div>
                        <div>
                          <span className="cp-evidence__label">置信度</span>
                          {m.answer.evidence.confidence > 0
                            ? `${Math.round(m.answer.evidence.confidence * 100)}%`
                            : "—"}
                        </div>
                        <div><span className="cp-evidence__label">生成方式</span>{m.answer.mode === "rule-based" ? "规则型分析（未调用 LLM）" : m.answer.mode} · {m.answer.provider}</div>
                      </div>
                      <div className="cp-msg__foot">
                        <button className="cp-mini" onClick={() => copy(m.answer!.summary)}>
                          <Copy size={11} /> 复制摘要
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="copilot__composer">
          <textarea
            className="cp-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="向 Copilot 提问…（Enter 发送，Shift+Enter 换行）"
            rows={2}
            aria-label="向 Copilot 提问"
          />
          <button className="btn btn--primary cp-send" onClick={submit} disabled={!draft.trim()}>
            <CornerDownLeft size={13} /> 发送
          </button>
        </div>
        <footer className="copilot__foot">
          规则型分析（LLM 未配置）· 已连接本地业务 API · 高风险操作必须人工审批
        </footer>
      </aside>

      {reviewTarget ? (
        <ActionConfirm
          action={reviewTarget}
          onCancel={() => setReviewTarget(null)}
          onConfirm={() => {
            markReviewed(reviewTarget.id);
            setReviewTarget(null);
            onNotice("已记录确认（演示环境）", "info");
          }}
        />
      ) : null}
    </>
  );
}








