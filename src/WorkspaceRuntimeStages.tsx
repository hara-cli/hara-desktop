import type { MessageTimingReport } from "./message-timing.ts";
import { useEffect, useRef, useState } from "react";
import { detectLocale, type makeT } from "./i18n";
import { formatRuntimeStageMs, runtimeStageActivities, runtimeStageIdentity, showRuntimeStageReport, runtimeStageDiagnosticsText,
  type RuntimeDiagnosticReceipt, type RuntimeStageReport } from "./runtime-stage-events";
import "./runtime-stage-events.css";

import { copyRuntimeDiagnostic } from "./runtime-failure";

type Translate = ReturnType<typeof makeT>;
interface ExportState { key: string; pending: boolean; failed: boolean; receipt: RuntimeDiagnosticReceipt | null }
export function WorkspaceRuntimeStages({ report, t, onExport, disabled = false, alwaysShow = false, messageTimings = [], forceVisible = false, technicalDetails = false, expanded = false, expandRequest, conversationLog = false }: {
  conversationLog?: boolean; expandRequest?: number; forceVisible?: boolean; technicalDetails?: boolean; expanded?: boolean; messageTimings?: readonly MessageTimingReport[];
  report: RuntimeStageReport; t: Translate; onExport?: (report: RuntimeStageReport) => Promise<RuntimeDiagnosticReceipt>; disabled?: boolean; alwaysShow?: boolean;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (expanded && details.current) { details.current.open = true; details.current.querySelector("summary")?.focus(); details.current.scrollIntoView?.({ block: "nearest" }); } }, [expanded, expandRequest]);
  const key = runtimeStageIdentity(report), liveKey = useRef(key), mounted = useRef(true), fence = useRef<string | null>(null);
  liveKey.current = key;
  const [state, setState] = useState<ExportState | null>(null);
  const [copyState, setCopyState] = useState<{ key: string; state: "copied" | "copyFailed" } | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = state?.key === key ? state : null;
  const generate = async () => {
    if (!onExport || disabled || fence.current === key) return;
    fence.current = key; setState({ key, pending: true, failed: false, receipt: null });
    try {
      const receipt = await onExport(report);
      if (mounted.current && liveKey.current === key) setState({ key, pending: false, failed: false, receipt });
    } catch {
      if (mounted.current && liveKey.current === key) setState({ key, pending: false, failed: true, receipt: null });
    } finally { if (fence.current === key) fence.current = null; }
  };
  const copy = async () => {
    if (disabled) return;
    const text = runtimeStageDiagnosticsText([report], messageTimings); if (!text) return;
    const clipboard = globalThis.navigator?.clipboard;
    const result = await copyRuntimeDiagnostic(text, clipboard ? value => clipboard.writeText(value) : undefined);
    if (mounted.current && liveKey.current === key) setCopyState({ key, state: result });
  };
  if (!forceVisible && !showRuntimeStageReport(report, alwaysShow)) return null;
  const technicalSummary = technicalDetails || report.state === "completed";
  const firstToken = report.events.find(event => event.kind === "first_token" && event.source !== "host");
  const firstOutput = report.events.find(event => event.kind === "first_output");
  const provenance = report.provenance;
  const startedAt = provenance ? new Date(provenance.startedAt).toLocaleString(detectLocale(), {
    dateStyle: "medium", timeStyle: "long",
  }) : null;
  const activities = runtimeStageActivities(report).filter(event => !technicalDetails || event.kind !== "complete"), measured = (value: number | null) => formatRuntimeStageMs(value) ?? t("ws.stages.unknown");
  return <details ref={details} className={"wsd-runtime-stages" + (alwaysShow ? "" : " is-compact") + (technicalDetails ? " is-conversation-failure" : "")} data-stage-display={alwaysShow ? "always" : "compact"} data-runtime-attempt={report.attemptId}>
    <summary><span>{t(conversationLog ? "ws.trace.timeByStage" : technicalSummary ? "ws.wait.technicalDetails" : "ws.stages.title")}</span>{!technicalSummary && !conversationLog ? <span className="wsd-runtime-stages-total">{measured(report.durationMs)}</span> : null}</summary>
    <div className="wsd-runtime-stages-body">
      <p className="wsd-runtime-stages-status" role={technicalDetails ? undefined : "status"}>{t(`ws.stages.state.${report.state}`)}</p>
      <dl className="wsd-runtime-stages-metadata">
        {provenance || !technicalDetails && !conversationLog ? <div><dt>{t("ws.stages.startedAt")}</dt><dd>{provenance && startedAt
          ? technicalDetails ? <time>{startedAt}</time> : <time dateTime={provenance.startedAt}>{startedAt}</time>
          : t("ws.stages.unknown")}</dd></div> : null}
        <div><dt>{t("ws.stages.runtime")}</dt><dd>{report.runtime.id}</dd></div>
        {report.runtime.readScope === "not_narrowed" ? <div><dt>{t("ws.permissions.readScope")}</dt><dd>{t("ws.permissions.readScopeNotNarrowed")}</dd></div> : null}
        {report.runtime.version || !technicalDetails && !conversationLog ? <div><dt>{t("ws.stages.version")}</dt><dd>{report.runtime.version ?? t("ws.stages.unknown")}</dd></div> : null}

        {report.runtime.model || !technicalDetails && !conversationLog ? <div><dt>{t("ws.stages.model")}</dt><dd>{report.runtime.model ?? t("ws.stages.unknown")}</dd></div> : null}
        {report.runtime.effort || !technicalDetails && !conversationLog ? <div><dt>{t("ws.stages.effort")}</dt><dd>{report.runtime.effort ?? t("ws.stages.unknown")}</dd></div> : null}
        {!technicalDetails && (!conversationLog || report.durationMs !== null) ? <div><dt>{t("ws.stages.total")}</dt><dd>{measured(report.durationMs)}</dd></div> : null}
        {firstToken || !technicalDetails && !conversationLog ? <div><dt>{t("ws.stages.first_token")}</dt><dd>{measured(firstToken?.offsetMs ?? null)}</dd></div> : null}
        {firstOutput ? <div><dt>{t("ws.stages.first_output")}</dt><dd>{measured(firstOutput.offsetMs)}</dd></div> : null}
        {!technicalDetails && report.errorKind ? <div><dt>{t("ws.stages.errorKind")}</dt><dd><code>{report.errorKind}</code></dd></div> : null}
      </dl>
      {!technicalDetails && !conversationLog && !firstToken ? <p className="wsd-runtime-stages-note">{t("ws.stages.firstUnknown")}</p> : null}
      {activities.length ? <ol className="wsd-runtime-stages-list">{activities.map(event => <li key={event.seq}>
        <span>{conversationLog && event.kind === "tool_call" && !event.toolName ? t("ws.trace.unnamedLogTool") : t(`ws.stages.kind.${event.kind}`, { n: event.call ?? "?", name: event.toolName ?? "?" })}</span>
        <span>{event.endRecorded ? technicalDetails ? formatRuntimeStageMs(event.durationMs) : measured(event.durationMs ?? (event.kind === "complete" ? report.durationMs : null))
          : t(report.state === "running" ? "ws.stages.pending" : "ws.stages.missingEnd")}</span>
        {event.outcome === "error" || event.outcome === "cancelled" ? <small>{t(event.outcome === "error" ? "ws.stages.state.error" : "ws.stages.state.cancelled")}</small> : null}
      </li>)}</ol> : technicalDetails ? null : <p>{t("ws.stages.empty")}</p>}
      {report.droppedEvents ? <p className="wsd-runtime-stages-note">{t("ws.stages.dropped", { n: report.droppedEvents })}</p> : null}
      <p className="wsd-runtime-stages-note">{t("ws.stages.overlap")}</p>
      <div className="wsd-runtime-stages-export">
        {onExport ? <button type="button" className="hs-btn sec" data-runtime-action="export" onClick={() => void generate()} disabled={disabled || current?.pending === true}>
          {t(current?.pending ? "ws.stages.exporting" : "ws.stages.export")}</button> : null}
        <button type="button" className="hs-btn sec" data-runtime-action="copy" onClick={() => void copy()} disabled={disabled}>{t("ws.stages.copy")}</button>
        {copyState?.key === key ? <p role="status">{t(copyState.state === "copied" ? "ws.runtimeDiagnostic.copied" : "ws.runtimeDiagnostic.copyFailed")}</p> : null}
        {!technicalDetails && copyState?.key === key && copyState.state === "copyFailed" ? <pre tabIndex={0}>{runtimeStageDiagnosticsText([report], messageTimings)}</pre> : null}
        <p className="wsd-runtime-stages-note">{t("ws.stages.privacy")}</p>
        {current?.failed ? <p role="alert">{t("ws.stages.exportFailed")}</p> : null}
        {current?.receipt ? <div className="wsd-runtime-stages-receipt" role="status"><strong>{t("ws.stages.saved")}</strong>
          <code tabIndex={0}>{current.receipt.path}</code><small>{current.receipt.bytes} bytes · SHA256</small><code>{current.receipt.sha256}</code></div> : null}
      </div>
    </div>
  </details>;
}
