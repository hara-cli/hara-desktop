import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { XCircleIcon } from "@heroicons/react/24/outline";
import type { makeT } from "./i18n";
import type { RuntimeStageReport } from "./runtime-stage-events";
import { formatWaitElapsed } from "./wait-timing";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import { WEB_HIDDEN } from "./workspace-web-search";
import { latestReasoningSentence, traceRows, traceToolAction, type WorkspaceLiveTrace } from "./workspace-live-trace";
import "./workspace-live-trace.css";

type T = ReturnType<typeof makeT>;
const emptyTrace = () => null;

export function useWorkspaceLiveTrace(model: WorkspaceDevModel): WorkspaceLiveTrace | null {
  return useSyncExternalStore(model.subscribeLiveTrace, model.getLiveTraceSnapshot, emptyTrace);
}

export function WorkspaceCurrentPlan({ model, t }: { model: WorkspaceDevModel; t: T }) {
  const trace = useWorkspaceLiveTrace(model);
  const plan = trace?.plan;
  if (!plan || trace.report.state !== "running") return null;
  const current = plan.entries.findIndex(entry => entry.status === "in_progress");
  return <details className="wsd-current-plan" key={trace.report.attemptId}>
    <summary>{current < 0 ? t("ws.trace.plan.title") : t("ws.trace.plan.progress", { step: current + 1, total: plan.entries.length })}</summary>
    <ol>{plan.entries.map(({ text, status }, index) => <li key={index} aria-current={index === current ? "step" : undefined}>
      <span className="wsd-current-plan-state">{t(`ws.trace.plan.state.${status}`)}</span><span>{text}</span>
    </li>)}</ol>
    {plan.truncated ? <p>{t("ws.trace.plan.truncated")}</p> : null}
  </details>;
}

export function WorkspaceReasoningSummary({ model, t }: { model: WorkspaceDevModel; t: T }) {
  const summary = useSyncExternalStore(model.subscribeLiveTrace, model.getReasoningSummarySnapshot, emptyTrace);
  if (!summary) return null;
  return <details className="wsd-reasoning-summary">
    <summary>{t("ws.trace.reasoningSummary.title")}</summary>
    <p>{t("ws.trace.reasoningSummary.about")}</p>
    <div className="wsd-reasoning-summary-text">{summary.text}</div>
    {summary.truncated ? <p>{t("ws.trace.reasoningSummary.truncated")}</p> : null}
  </details>;
}

export function WorkspaceTraceResult({ report, t, onViewLog }: {
  report: RuntimeStageReport; t: T; onViewLog?: () => void;
}) {
  if (report.state !== "error" && report.state !== "cancelled" && report.state !== "incomplete") return null;
  const { failures } = traceRows(report);
  return <div className="wsd-trace-result" data-trace-result={report.state}>
    <XCircleIcon className="hico" aria-hidden="true" />
    <span>{t(`ws.trace.${report.state}`)}
      {failures ? <> · {t("ws.trace.failedSteps", { n: failures })}</> : null}</span>
    {onViewLog ? <button type="button" className="hs-btn ghost" onClick={onViewLog}>{t("ws.trace.log")}</button> : null}
  </div>;
}

function statusLabel(trace: WorkspaceLiveTrace, t: T): string {
  if (trace.waitingFor === "rate_limit") return t("ws.rateLimit.waiting");
  if (trace.waitingFor) return t(trace.waitingFor === "question" ? "ws.wait.question" : "ws.wait.approval");
  if (trace.phase === "settled") return t(trace.report.state === "error" ? "ws.trace.error" : trace.report.state === "cancelled"
    ? "ws.trace.cancelled" : trace.report.state === "incomplete" ? "ws.trace.incomplete" : "ws.wait.finalizing");
  if (trace.delivery === "buffered") return t("ws.trace.working");
  const tools = trace.active.filter(span => span.kind === "tool_call");
  const quiet = (tools.length ? tools : trace.active).filter(span => span.quiet).sort((a, b) => a.lastActivityMs - b.lastActivityMs);
  const span = quiet[0] ?? tools[0];
  if (span) {
    const action = traceToolAction(span.toolName), tool = t(`ws.trace.action.${action}`);
    const webSearch = span.toolName === "web_search" ? trace.webSearches?.find(step => step.seq === span.seq) : undefined;
    const name = webSearch ? (webSearch.query === WEB_HIDDEN ? t("ws.web.searchingHidden") : t("ws.web.searchingQuery", { query: webSearch.query })) : span.kind === "model_roundtrip" ? t("ws.trace.thinking")
      : action !== "generic" && (span.targetLabel || span.quiet) ? t(`ws.trace.namedAction.${action}`) + (span.targetLabel ? ` · ${span.targetLabel}` : "") : tool;
    if (span.quiet) {
      const label = t(span.kind === "model_roundtrip" ? "ws.trace.noProgress" : "ws.trace.quiet",
        { name, time: formatWaitElapsed(trace.elapsedMs - span.lastActivityMs) });
      return tools.length > 1 ? `${label} · ${t("ws.trace.other", { n: tools.length - 1 })}` : label;
    }
    return tools.length > 1 ? t("ws.trace.parallel", { n: tools.length }) : name;
  }
  return trace.phase === "starting" ? t("ws.trace.starting")
    : t(`ws.trace.${trace.phase === "tool" || trace.phase === "waiting" ? "working" : trace.phase}`);
}

export function WorkspaceTraceStatus({ trace, t, stop, canStop, waitingForFolder = false }: {
  trace: WorkspaceLiveTrace; t: T; stop(): void; canStop: boolean; waitingForFolder?: boolean;
}) {
  const label = waitingForFolder || trace.waitingFor === "folder_access" ? t("ws.folderAccess.waiting") : statusLabel(trace, t);
  const thought = !waitingForFolder && !trace.waitingFor && trace.phase === "thinking" && trace.delivery === "live"
    && !trace.active.some(span => span.quiet || span.kind === "tool_call") && trace.reasoningSummary
    ? latestReasoningSentence(trace.reasoningSummary.text) : "";
  const urgent = waitingForFolder || trace.waitingFor !== null || trace.phase === "settled";
  const [display, setDisplay] = useState(label);
  const [announced, setAnnounced] = useState(label);
  const lastDisplay = useRef(0), lastAnnounced = useRef(0);
  useEffect(() => { lastDisplay.current = lastAnnounced.current = performance.now(); }, []);
  useEffect(() => {
    if (label === display) return;
    const timer = setTimeout(() => { lastDisplay.current = performance.now(); setDisplay(label); },
      urgent ? 0 : Math.max(0, 400 - (performance.now() - lastDisplay.current)));
    return () => clearTimeout(timer);
  }, [label, display, urgent]);
  useEffect(() => {
    if (display === announced) return;
    const timer = setTimeout(() => { lastAnnounced.current = performance.now(); setAnnounced(display); },
      Math.max(0, 5000 - (performance.now() - lastAnnounced.current)));
    return () => clearTimeout(timer);
  }, [display, announced]);
  return <div className="wsd-trace-status">
    <span className="wsd-trace-announcement" role="status">{announced}</span>
    <span className={thought ? "wsd-reasoning-sentence" : undefined} aria-hidden={thought ? undefined : true}>{thought || (urgent ? label : display)}</span>
    <button type="button" className="hs-btn sec wsd-wait-stop" onClick={stop} disabled={!canStop}>
      {t("ws.wait.action.stop")}
    </button>
  </div>;
}
