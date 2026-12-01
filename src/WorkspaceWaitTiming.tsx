import { createPortal } from "react-dom";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { makeT } from "./i18n";
import type { ContextCompactionView } from "./context-compaction";
import type { MessageTimingReport } from "./message-timing";
import { copyRuntimeDiagnostic, runtimeCooldownRemaining } from "./runtime-failure";
import { nativeSessionOriginAttempt, runtimeTurnFailure } from "./workspace-resume";
import { runtimeStageDiagnosticsText, type RuntimeDiagnosticReceipt, type RuntimeStageReport } from "./runtime-stage-events";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import { currentProviderFailure, currentWaitReport, deriveWaitingView, failureActions, formatWaitElapsed, timingFor, timingForRun, timingSummary, waitFailureKind, waitSnapshotPending,
  type LocalWaitTiming, type TimingAction, type WaitConversation } from "./wait-timing";
import { WorkspaceRuntimeStages } from "./WorkspaceRuntimeStages";
import "./wait-timing.css";
import { WorkspaceTraceStatus, useWorkspaceLiveTrace } from "./WorkspaceLiveTrace";
import { HaraMascot } from "./HaraMascot";
import { mascotStateForWaitPhase } from "./hara-mascot";
type T = ReturnType<typeof makeT>;
const noPreview = () => null;
const TOOL_NAMES: Record<string, string> = { read_file: "read", workspace_read: "read", write_file: "write", workspace_write: "write", edit_file: "edit", ls: "list", grep: "search", glob: "search", web_search: "search", agent_list: "lookup", task_intake: "lookup", workspace_verify: "lookup", agent_create: "create", ask_user: "ask", ask_user_question: "ask" };
export function friendlyTool(name: string | null, t: T): string { return t(`ws.wait.tool.${TOOL_NAMES[name ?? ""] ?? "generic"}` as Parameters<T>[0]); }
/** Only this text node ticks. No transcript render or snapshot RPC is scheduled by a second. */
export function WaitElapsed({ local, now, frozen, label }: { local: LocalWaitTiming; now(): number; frozen?: number | null; label: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paint = () => { const elapsed = frozen ?? Math.max(0, now() - local.startedAtMs);
      if (ref.current) ref.current.textContent = elapsed >= 2000 ? formatWaitElapsed(elapsed, frozen != null) : "";
      if (frozen == null) timer = setTimeout(paint, Math.max(25, 1000 - elapsed % 1000)); };
    paint(); return () => clearTimeout(timer);
  }, [local.startedAtMs, now, frozen]);
  return <span className="wsd-wait-elapsed" ref={ref} aria-label={label} aria-live="off" />;
}
function useWaiting(model: WorkspaceDevModel) {
  const observed = useSyncExternalStore(model.subscribeWaitTiming, model.getWaitTimingSnapshot, noPreview);
  const preview = useSyncExternalStore(model.subscribeAssistantPreview, model.getAssistantPreviewSnapshot, noPreview);
  const [, wake] = useState(0), view = model.getSnapshot(), w = view.workspace;
  const requestPending = w ? waitSnapshotPending(w.conversation, observed, view.sending, view.pendingUnknown) : false;
  const local = w ? requestPending ? observed && !observed.runId ? observed : null
    : timingForRun(w.conversation, observed) : null;
  const reports = w && !requestPending ? model.runtimeStageReports() : [];
  const report = w && !requestPending ? currentWaitReport(w.conversation, reports, local) : undefined;
  const nativeOrigin = w ? nativeSessionOriginAttempt(w.conversation, reports) !== null : false;
  const timing = report && w ? timingFor(report, w.conversation.messageTimings ?? []) : undefined;
  const folderWaiting = model.folderAccessScope?.() != null;
  const derived = w ? deriveWaitingView({ conversation: w.conversation, report, timing, local, now: local ? model.waitClock.now() : 0,
    sending: requestPending && !view.pendingUnknown, preview: preview?.runId === w.conversation.runId,
    approvalCount: w.approvals.length + Number(folderWaiting), pendingUnknown: view.pendingUnknown }) : null;
  useEffect(() => { if (derived?.nextWakeMs == null) return;
    const timer = setTimeout(() => wake(value => value + 1), derived.nextWakeMs); return () => clearTimeout(timer);
  }, [local, derived?.phase, derived?.hint, derived?.nextWakeMs]);
  return { local, view, w, report, derived, folderWaiting, requestPending, nativeOrigin };
}
export function WorkspaceOptimisticMessage({ model, t }: { model: WorkspaceDevModel; t: T }) {
  const text = useSyncExternalStore(model.subscribeWaitTiming, model.getOptimisticMessage, noPreview);
  return text ? <div className="hs-msg me wsd-message is-user wsd-optimistic"><div className="hs-bub wsd-bubble">{text}<small>{t("ws.wait.sending")}</small></div></div> : null;
}
export function compactFailureHandled(c: WaitConversation, report?: RuntimeStageReport, providerFailure = false, nativeOrigin = false): boolean {
  return Boolean(!nativeOrigin && (report?.errorKind || providerFailure) && ["error", "blocked", "needs_recovery"].includes(c.state)
    && c.nativeSession?.status !== "recovery_needed" && c.nativeSession?.status !== "new_session_required");
}
export function WorkspaceWaiting({ model, t, name, runtime, disabled, onSettings, onExportStage, mascot = false }: { model: WorkspaceDevModel; t: T; name: string; runtime: string; disabled: boolean; onSettings(action: TimingAction): void; onExportStage?: (report: RuntimeStageReport) => Promise<RuntimeDiagnosticReceipt>; /** Main Hara only: show the 24px mascot face as the status mark. */ mascot?: boolean }) {
  const { local, view, w, report, derived, folderWaiting, requestPending, nativeOrigin } = useWaiting(model);
  const trace = useWorkspaceLiveTrace(model);
  const [newSession, setNewSession] = useState(false), dialog = useRef<HTMLDialogElement>(null);
  const [cooldownNow, setCooldownNow] = useState(Date.now);
  const diagnostic = w ? runtimeTurnFailure(w.conversation.blockReason, runtime)?.diagnostic : undefined;
  const cooldown = diagnostic ? runtimeCooldownRemaining(diagnostic, cooldownNow) : 0;
  useEffect(() => { if (cooldown <= 0) return; const timer = setTimeout(() => setCooldownNow(Date.now()), Math.min(1000, cooldown)); return () => clearTimeout(timer); }, [cooldown]);
  useEffect(() => { if (newSession) dialog.current?.showModal(); else dialog.current?.close(); }, [newSession]);
  if (!w || !derived) return null;
  const busy = ["running", "draining"].includes(w.conversation.state);
  const canStop = !disabled && !view.loading && w.conversation.state === "running"
    && Boolean(w.conversation.runId);
  const canNew = model.supportsNativeSessions() && Boolean(w.conversation.nativeSession);
  const act = (action: TimingAction) => { if (disabled) return; if (action === "stop") { if (canStop) void model.cancel(); }
    else if (action === "verify") void model.verifyPending(); else if (action === "retry") { if (!cooldown) void model.send(true); }
    else if (action === "new-session") setNewSession(true); else onSettings(action); };
  if (trace && !disabled && busy && !view.pendingUnknown && trace.phase !== "settled") return <WorkspaceTraceStatus key={trace.report.attemptId}
    trace={trace} runtime={runtime} t={t} waitingForFolder={folderWaiting} canStop={canStop} stop={() => act("stop")} />;
  const provider = currentProviderFailure(w.conversation, model.supportsProviderOutcome?.() === true, requestPending);
  const failure = !requestPending && compactFailureHandled(w.conversation, report, Boolean(provider), nativeOrigin);
  const failureKind = waitFailureKind(report);
  const canRetry = !busy && !view.pendingUnknown && !view.runtimeBlocked && w.conversation.resumeAdmission?.allowed === true;
  const providerAction = provider && (["subscription", "subscription_or_billing", "billing", "auth", "invalid_request"].includes(provider.kind)
    ? "change-connection" : canRetry && (provider.retryable || provider.kind === "unknown") ? "retry" : provider.kind === "network" ? "proxy-settings" : null);
  const action = provider ? providerAction : failureKind === "runtime_failed" && canRetry ? "retry"
    : failureActions(failureKind, { canRetry, canNewSession: canNew, contextFull: w.conversation.nativeSession?.status === "new_session_required" })[0];
  const phaseText = folderWaiting ? t("ws.folderAccess.waiting") : t(`ws.wait.${derived.phase}` as Parameters<T>[0], { runtime, name: friendlyTool(derived.activity?.toolName ?? null, t) });
  return <>
    {failure ? <div className="wsd-wait-failure" data-wait-failure={provider?.kind ?? failureKind}>
      <div className="wsd-wait-failure-line">
        <p role="alert">{provider ? t(`ws.wait.provider.${provider.kind}`) : failureKind ? t(`ws.wait.failure.${failureKind}`) : null}</p>
        {action ? <button type="button" className="hs-btn sec" disabled={disabled || action === "retry" && cooldown > 0}
          onClick={() => act(action)}>{t(`ws.wait.action.${action}`)}</button> : null}
      </div>
      {cooldown > 0 ? <small>{t("ws.runtimeDiagnostic.cooldown", { seconds: Math.ceil(cooldown / 1000) })}</small> : null}
      {report?.errorKind ? <WorkspaceRuntimeStages report={report} t={t} messageTimings={w.conversation.messageTimings}
        technicalDetails forceVisible onExport={onExportStage} disabled={disabled} /> : null}
    </div> : derived.visible || busy ? <div className="wsd-wait" data-wait-phase={derived.phase}>
      <div className="wsd-wait-line">{mascot ? <HaraMascot state={mascotStateForWaitPhase(derived.phase)} variant="face" size={24} decorative /> : <span className="wsd-wait-dot" aria-hidden="true" />}<span role="status">{name} · {phaseText}</span>
        {local && derived.showSeconds ? <WaitElapsed local={local} now={model.waitClock.now} frozen={derived.phase === "finalizing" ? local.repliedElapsedMs : null} label={t("ws.wait.elapsed")} /> : null}
        {derived.phase === "unknown" ? <button type="button" className="hs-btn sec" disabled={disabled} onClick={() => act("verify")}>{t("ws.wait.action.verify")}</button> : null}
        {busy ? <button type="button" className={"hs-btn sec wsd-wait-stop" + (["silent", "no_first"].includes(derived.hint ?? "") ? " is-emphasized" : "")} onClick={() => act("stop")} disabled={!canStop}>{t("ws.wait.action.stop")}</button> : null}
      </div>
      {derived.activity && !folderWaiting ? <div className={"wsd-wait-tool" + (derived.activity.endRecorded ? " is-finished" : "")} key={`${report?.attemptId}:${derived.activity.seq}`}>
        {derived.activity.endRecorded ? t("ws.wait.tool.done", { name: friendlyTool(derived.activity.toolName, t) }) : friendlyTool(derived.activity.toolName, t)}{derived.activity.targetLabel ? <> · <bdi>{derived.activity.targetLabel}</bdi></> : null} · {t("ws.wait.tool.call", { n: derived.activity.call ?? derived.toolCount })}</div> : null}
      {derived.hint ? <p className="wsd-wait-hint" role="status">{t(`ws.wait.hint.${derived.hint}`, { runtime })}{derived.highEffort ? " " + t("ws.wait.hint.high") : ""}
        {derived.hint === "long_history" && canNew ? <> <button type="button" className="hs-btn ghost" disabled={disabled} onClick={() => act("new-session")}>{t("ws.wait.action.new-session")}</button></> : null}</p> : null}
    </div> : null}
    <dialog className="wsd-wait-dialog" ref={dialog} onCancel={() => setNewSession(false)} onClose={() => setNewSession(false)} aria-label={t("ws.wait.newSessionTitle")}>
      <h3>{t("ws.wait.newSessionTitle")}</h3><p>{t("ws.wait.newSessionBusy")}</p><div className="wsd-wait-actions">
        {!busy ? <button type="button" className="hs-btn pri" disabled={disabled || view.sending || view.pendingUnknown} onClick={() => { setNewSession(false); void model.newNativeSession(); }}>{t("ws.wait.action.new-session")}</button> : null}
        <button type="button" className="hs-btn ghost" onClick={() => setNewSession(false)}>{t("ws.wait.close")}</button></div>
    </dialog>
  </>;
}
export function WorkspaceTimingChip({ report, timings = [], compactions = [], t, disabled, onDiagnostics }: {
  report: RuntimeStageReport; timings?: readonly MessageTimingReport[]; conversation?: WaitConversation; compactions?: readonly ContextCompactionView[]; t: T; disabled?: boolean; onDiagnostics(): void;
}) {
  const [open, setOpen] = useState(false), [copy, setCopy] = useState<"copied" | "copyFailed" | null>(null);
  const root = useRef<HTMLSpanElement>(null), popover = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), pinned = useRef(false), id = useId();
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const contains = (node: Node | null) => Boolean(node && (root.current?.contains(node) || popover.current?.contains(node)));
  useLayoutEffect(() => {
    if (!open) { setPosition(null); return; }
    const place = () => { const anchor = trigger.current?.getBoundingClientRect(), panel = popover.current?.getBoundingClientRect();
      if (!anchor || !panel) return;
      const left = Math.max(8, Math.min(window.innerWidth - panel.width - 8, anchor.right - panel.width));
      const top = anchor.top - panel.height - 6 >= 8 ? anchor.top - panel.height - 6 : Math.max(8, Math.min(window.innerHeight - panel.height - 8, anchor.bottom + 6));
      setPosition({ left, top }); };
    place(); window.addEventListener("resize", place); window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, copy]);
  useEffect(() => { if (!open) return; const outside = (event: PointerEvent) => { if (!contains(event.target as Node)) { setOpen(false); pinned.current = false; } };
    document.addEventListener("pointerdown", outside); return () => document.removeEventListener("pointerdown", outside); }, [open]);
  const timing = timingFor(report, timings), summary = timingSummary(report, timing), slow = (summary.totalMs ?? 0) > 30_000;
  const ms = (value: number | null) => value === null ? t("ws.wait.unknownValue") : formatWaitElapsed(value, true);
  const effort = report.runtime.effort, source = report.runtime.effortSource;
  const knownEffort = effort && ["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(effort) ? t(`ws.wait.effort.${effort}` as Parameters<T>[0]) : t("ws.wait.unknownValue");
  const compacted = compactions.some(row => row.sessionId === report.sessionId && row.agentId === report.agentId && row.historyStart <= report.historyStart && row.status === "completed");
  const phases = [["prepareLabel", summary.prepareMs], ["startupLabel", summary.startupMs], ["firstLabel", summary.firstTokenMs], ["generationLabel", summary.generationMs], ["toolLabel", summary.toolMs], ["finalizeLabel", summary.finalizeMs]] as const;
  const sum = phases.reduce((total, [, duration]) => total + Math.max(0, duration ?? 0), 0), longest = Math.max(...phases.map(([, duration]) => duration ?? 0));
  return <span className={"wsd-timing-wrap" + (slow ? " is-slow" : "")} ref={root}
    onBlur={event => { if (!contains(event.relatedTarget)) { setOpen(false); pinned.current = false; } }} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); pinned.current = false; trigger.current?.focus(); } }}>
    <button type="button" ref={trigger} className="wsd-timing-chip" aria-expanded={open} aria-controls={id} aria-label={`${t("ws.wait.details")} · ${ms(summary.totalMs)}`} onClick={() => { pinned.current = !pinned.current; setOpen(pinned.current); }}>
      {slow ? <span className="hd-slow-dot" aria-label={t("ws.wait.slow")} /> : null}{ms(summary.totalMs)}
    </button>
    {open ? createPortal(<div ref={popover} className="wsd-timing-popover" role="region" id={id} aria-label={t("ws.wait.details")} style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? "visible" : "hidden" }} onPointerLeave={event => { if (!pinned.current && !contains(event.relatedTarget as Node) && !contains(document.activeElement)) setOpen(false); }}>
      <strong>{t("ws.wait.details")} · {ms(summary.totalMs)}</strong>
      <div className="hd-phase-bar" role="img" aria-label={t("ws.wait.overlap")}>{phases.map(([name, duration], index) => duration != null && duration > 0 ? <span key={name} className={duration === longest ? "is-longest" : ""} style={{ flexGrow: sum ? duration / sum : 0, opacity: .42 + index * .08 }} aria-label={`${t(`ws.wait.${name}`)} ${ms(duration)}`} /> : null)}</div><dl>
        {([["prepareLabel", summary.prepareMs], ["startupLabel", summary.startupMs], ["firstLabel", summary.firstTokenMs], ["generationLabel", summary.generationMs]] as const).map(([key, value]) => <div key={key}><dt>{t(`ws.wait.${key}`)}</dt><dd>{ms(value)}</dd></div>)}
        <div><dt>{t("ws.wait.toolLabel")}</dt><dd>{summary.toolCalls ? t("ws.wait.observedTools", { n: summary.toolCalls, duration: ms(summary.toolMs) }) : t("ws.wait.unknownValue")}</dd></div>
        <div><dt>{t("ws.wait.finalizeLabel")}</dt><dd>{ms(summary.finalizeMs)}</dd></div>
        <div><dt>{t("ws.wait.effortLabel")}</dt><dd>{source ? t(`ws.wait.${source === "user" ? "fixed" : source}`) + " → " : ""}{knownEffort}</dd></div>
        <div><dt>{t("ws.wait.contextLabel")}</dt><dd>{compacted ? t("ws.wait.contextCompacted") : report.contextTokens !== undefined ? t("ws.wait.contextTokens", { n: report.contextTokens }) : t("ws.wait.unknownValue")}</dd></div>
      </dl><small>{t(summary.totalSource === "runtime" ? "ws.wait.runtimeTotal" : "ws.wait.overlap")}</small>
      <span className="wsd-wait-actions"><button type="button" className="hs-btn sec" onClick={() => { setOpen(false); pinned.current = false; onDiagnostics(); }}>{t("ws.wait.fullDiagnostics")}</button>
        <button type="button" className="hs-btn ghost" disabled={disabled} onClick={async () => { const text = runtimeStageDiagnosticsText([report], timings); if (text) setCopy(await copyRuntimeDiagnostic(text, navigator.clipboard ? value => navigator.clipboard.writeText(value) : undefined)); }}>{t("ws.wait.copy")}</button></span>
      {copy ? <span role="status">{t(`ws.wait.${copy}`)}</span> : null}{copy === "copyFailed" ? <pre tabIndex={0}>{runtimeStageDiagnosticsText([report], timings)}</pre> : null}
    </div>, document.body) : null}
  </span>;
}
