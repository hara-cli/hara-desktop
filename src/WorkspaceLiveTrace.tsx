import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { CheckIcon, XMarkIcon } from "@heroicons/react/20/solid";
import type { makeT } from "./i18n";
import type { RuntimeStageReport } from "./runtime-stage-events";
import { formatWaitElapsed } from "./wait-timing";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import { traceRows, traceToolAction, type TraceRow, type WorkspaceLiveTrace } from "./workspace-live-trace";
import "./workspace-live-trace.css";

type T = ReturnType<typeof makeT>;
const emptyTrace = () => null;

export function useWorkspaceLiveTrace(model: WorkspaceDevModel): WorkspaceLiveTrace | null {
  return useSyncExternalStore(model.subscribeLiveTrace, model.getLiveTraceSnapshot, emptyTrace);
}

function Failure({ error, t }: { error: RuntimeStageReport["errorKind"]; t: T }) {
  return <>{error ? t(`ws.wait.failure.${error}`) : t("ws.trace.stepFailed")}</>;
}

function TraceRows({ rows, t }: { rows: readonly TraceRow[]; t: T }) {
  return rows.length ? <ol className="wsd-trace-rows">{rows.map(row => {
    if (row.kind === "retry") return <li key={row.seq}>{t("ws.trace.retry", { n: row.count })} · <Failure error={row.error} t={t} /></li>;
    const genericCompletion = row.action === "generic" && row.outcome === "completed";
    return <li key={row.seq} className={row.outcome === "error" ? "is-error" : undefined}>
      <span className="wsd-trace-icon" aria-hidden="true">{row.outcome === "completed" ? <CheckIcon /> : <XMarkIcon />}</span><span>
        {genericCompletion ? t(row.count === 1 ? "ws.trace.toolUsed" : "ws.trace.toolsUsed", { n: row.count }) : t(`ws.trace.action.${row.action}`)}
        {row.action !== "generic" && row.target ? <> · <bdi>{row.target}</bdi></> : null}
        {!genericCompletion && row.count > 1 ? <> · {t(row.outcome === "error" ? "ws.trace.tried" : "ws.trace.group", { n: row.count })}</> : null}
        {row.outcome === "error" ? <> · <Failure error={row.error} t={t} /></>
          : row.outcome === "cancelled" ? <> · {t("ws.stages.state.cancelled")}</> : null}
      </span>
    </li>;
  })}</ol> : null;
}

export function WorkspaceLiveSteps({ model, t, enabled, follow, waitingForFolder = false }: {
  model: WorkspaceDevModel; t: T; enabled: boolean; follow(): void; waitingForFolder?: boolean;
}) {
  const trace = useWorkspaceLiveTrace(model);
  const previous = useRef<RuntimeStageReport | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const workspace = model.getSnapshot().workspace;
  const runId = workspace?.conversation.runId;
  const active = workspace && ["running", "draining"].includes(workspace.conversation.state);
  useEffect(() => {
    if (trace) {
      previous.current = trace.report;
      setAnnouncement("");
      return;
    }
    const report = previous.current;
    if (!report || active) return;
    previous.current = null;
    if (workspace?.workspaceId !== report.workspaceId || workspace.resourceGeneration !== report.resourceGeneration
      || workspace.selectedAgentId !== report.agentId || workspace.conversation.sessionId !== report.sessionId) return;
    const finished = model.runtimeStageReports().find(row => row.runId === report.runId && row.attemptId === report.attemptId);
    if (finished?.state === "completed") setAnnouncement(t("ws.trace.done", { n: traceRows(finished).steps }));
  }, [trace, active, runId, workspace, model, t]);
  const rows = enabled && trace?.delivery === "live" ? traceRows(trace.report).rows : [];
  const last = rows[rows.length - 1];
  const lastSeq = last?.seq, count = last?.count;
  useLayoutEffect(() => { if (lastSeq !== undefined) follow(); }, [lastSeq, count, follow]);
  const limit = trace?.waitingFor || waitingForFolder ? 2 : 5;
  return <div className="wsd-trace-live">
    <span className="wsd-trace-announcement" aria-live="polite">{announcement}</span>
    {rows.length > limit ? <p>{t("ws.trace.earlier", { n: rows.length - limit })}</p> : null}
    <TraceRows rows={rows.slice(-limit)} t={t} />
  </div>;
}

export function WorkspaceTraceSummary({ report, t, children }: {
  report: RuntimeStageReport; t: T; children?: ReactNode;
}) {
  const { rows, steps, failures } = traceRows(report);
  if (report.state === "running" || (!steps && !rows.length && report.state === "completed")) return null;
  const exceptional = report.state === "incomplete" || report.state === "cancelled" || report.state === "error";
  return <details className="wsd-trace-summary" open={exceptional || undefined}>
    <summary>
      {t(report.state === "completed" || report.state === "blocked" ? "ws.trace.summary" : `ws.trace.${report.state}`, { n: steps })}
      {failures ? <> · {t("ws.trace.failedSteps", { n: failures })}</> : null}
      {report.durationMs !== null ? <span className="wsd-trace-duration">
        {formatWaitElapsed(report.durationMs, true)}
      </span> : null}
    </summary>
    <TraceRows rows={rows} t={t} />
    {report.errorKind ? <p><Failure error={report.errorKind} t={t} /></p> : null}
    {report.droppedEvents ? <p>{t("ws.stages.dropped", { n: report.droppedEvents })}</p> : null}
    {children}
  </details>;
}

function statusLabel(trace: WorkspaceLiveTrace, runtime: string, t: T): string {
  if (trace.waitingFor) return t(trace.waitingFor === "question" ? "ws.wait.question" : "ws.wait.approval");
  if (trace.phase === "settled") return t(trace.report.state === "error" ? "ws.trace.error" : trace.report.state === "cancelled"
    ? "ws.trace.cancelled" : trace.report.state === "incomplete" ? "ws.trace.incomplete" : "ws.wait.finalizing");
  if (trace.delivery === "buffered") return t("ws.trace.buffered");
  const tools = trace.active.filter(span => span.kind === "tool_call");
  const quiet = (tools.length ? tools : trace.active).filter(span => span.quiet).sort((a, b) => a.lastActivityMs - b.lastActivityMs);
  const span = quiet[0] ?? tools[0];
  if (span) {
    const action = traceToolAction(span.toolName), tool = t(`ws.trace.action.${action}`);
    const name = span.kind === "model_roundtrip" ? t("ws.trace.thinking")
      : action !== "generic" && span.targetLabel ? `${tool} · ${span.targetLabel}` : tool;
    if (span.quiet) {
      const label = t(span.kind === "model_roundtrip" ? "ws.trace.noProgress" : "ws.trace.quiet",
        { name, time: formatWaitElapsed(trace.elapsedMs - span.lastActivityMs) });
      return tools.length > 1 ? `${label} · ${t("ws.trace.other", { n: tools.length - 1 })}` : label;
    }
    return tools.length > 1 ? t("ws.trace.parallel", { n: tools.length }) : name;
  }
  return trace.phase === "starting" ? t("ws.trace.starting", { runtime })
    : t(`ws.trace.${trace.phase === "tool" || trace.phase === "waiting" ? "working" : trace.phase}`);
}

export function WorkspaceTraceStatus({ trace, runtime, t, stop, canStop, waitingForFolder = false }: {
  trace: WorkspaceLiveTrace; runtime: string; t: T; stop(): void; canStop: boolean; waitingForFolder?: boolean;
}) {
  const label = waitingForFolder || trace.waitingFor === "folder_access" ? t("ws.folderAccess.waiting") : statusLabel(trace, runtime, t);
  const urgent = waitingForFolder || trace.waitingFor !== null || trace.phase === "settled";
  const [display, setDisplay] = useState(label);
  const [announced, setAnnounced] = useState(label);
  const lastDisplay = useRef(0), lastAnnounced = useRef(0), elapsed = useRef<HTMLSpanElement>(null);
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
  useEffect(() => {
    const began = performance.now();
    const paint = () => {
      const ms = trace.elapsedMs + (trace.phase === "settled" ? 0 : performance.now() - began);
      if (!elapsed.current) return;
      elapsed.current.textContent = formatWaitElapsed(ms);
      elapsed.current.classList.toggle("is-slow", ms > 30_000);
    };
    paint();
    if (trace.phase === "settled") return;
    const timer = setInterval(paint, 1000);
    return () => clearInterval(timer);
  }, [trace.elapsedMs, trace.phase]);
  return <div className="wsd-trace-status">
    <span className="wsd-trace-announcement" role="status">{announced}</span>
    <span aria-hidden="true">{urgent ? label : display}</span>
    <span className="wsd-trace-duration" ref={elapsed} aria-label={t("ws.wait.elapsed")} aria-live="off">{formatWaitElapsed(trace.elapsedMs)}</span>
    <button type="button" className="hs-btn sec wsd-wait-stop" onClick={stop} disabled={!canStop}>
      {t("ws.wait.action.stop")}
    </button>
  </div>;
}
