import { canUseWorkspaceAgent } from "./workspace-native-zero-connection";
import { currentClaudeOutcome, currentClaudeReset, type ClaudeOutcome } from "./claude-outcome";
import { localInteractionClock, localInteractionTime } from "./workspace-interaction-lifecycle";
import { readRateLimit, type WorkspaceRateLimit } from "./workspace-rate-limit";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { makeT } from "./i18n";
import { runtimeCooldownRemaining } from "./runtime-failure";
import { nativeSessionOriginAttempt, runtimeTurnFailure } from "./workspace-resume";
import type { RuntimeStageReport } from "./runtime-stage-events";
import type { WorkspaceDevModel, WorkspaceDevSnapshot } from "./workspace-dev-state";
import { currentProviderFailure, currentRuntimeAdmission, currentWaitReport, deriveWaitingView, failureActions, runtimeAdmissionAction, timingFor, timingForRun, waitFailureKind, waitSnapshotPending,
  type TimingAction, type WaitConversation } from "./wait-timing";
import "./wait-timing.css";
import { WorkspaceTraceStatus, useWorkspaceLiveTrace } from "./WorkspaceLiveTrace";
import { HaraMascot } from "./HaraMascot";
import { mascotStateForWaitPhase } from "./hara-mascot";
type T = ReturnType<typeof makeT>;
const noPreview = () => null;
const TOOL_NAMES: Record<string, string> = { read_file: "read", workspace_read: "read", write_file: "write", workspace_write: "write", edit_file: "edit", ls: "list", grep: "search", glob: "search", web_search: "search", agent_list: "lookup", task_intake: "lookup", workspace_verify: "lookup", agent_create: "create", ask_user: "ask", ask_user_question: "ask" };
export function friendlyTool(name: string | null, t: T): string { return t(`ws.wait.tool.${TOOL_NAMES[name ?? ""] ?? "generic"}` as Parameters<T>[0]); }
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
  return { view, w, report, reports, derived, folderWaiting, requestPending, nativeOrigin };
}
export function WorkspaceOptimisticMessage({ model, t }: { model: WorkspaceDevModel; t: T }) {
  const text = useSyncExternalStore(model.subscribeWaitTiming, model.getOptimisticMessage, noPreview);
  return text ? <div className="hs-msg me wsd-message is-user wsd-optimistic"><div className="hs-bub wsd-bubble">{text}<small>{t("ws.wait.sending")}</small></div></div> : null;
}
export function compactFailureHandled(c: WaitConversation, report?: RuntimeStageReport, providerFailure = false, nativeOrigin = false): boolean {
  const claudeMarker = report?.runtime.id === "claude" && runtimeTurnFailure(c.blockReason, "claude");
  return Boolean(!nativeOrigin && (providerFailure || report?.errorKind && !claudeMarker) && ["error", "blocked", "needs_recovery"].includes(c.state)
    && c.nativeSession?.status !== "recovery_needed" && c.nativeSession?.status !== "new_session_required");
}
function WorkspaceRateLimitStatus({ rate, workspace, model, t, locale, disabled, canResume, onConnection, onViewLog }: {
  rate: WorkspaceRateLimit; workspace: WorkspaceDevSnapshot; model: WorkspaceDevModel; t: T; locale?: string; disabled: boolean; canResume: boolean;
  onConnection?(): void; onViewLog?(): void;
}) {
  const [pausing, setPausing] = useState(false);
  const [now, setNow] = useState(Date.now);
  const { state, resetAt, runId } = rate;
  const deadline = resetAt === null ? null : Date.parse(resetAt);
  useEffect(() => {
    if (disabled || deadline === null || state === "missed" || state === "paused") return;
    // Core owns retries. At the deadline, this timer only requests a fresh snapshot.
    const timer = setTimeout(() => { setNow(Date.now()); void model.refresh(); },
      Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [model, deadline, state, runId, disabled]);
  const time = resetAt === null ? "" : localInteractionClock(resetAt, locale);
  const due = deadline === null || deadline <= now;
  const currentRun = () => {
    const latest = model.getSnapshot();
    const selected = latest.workspace;
    if (!selected || selected.workspaceId !== workspace.workspaceId || selected.resourceGeneration !== workspace.resourceGeneration
      || selected.selectedAgentId !== workspace.selectedAgentId || selected.conversation.sessionId !== workspace.conversation.sessionId
      || latest.freshTask) return false;
    const current = readRateLimit(selected.conversation.rateLimit, selected.conversation.runId);
    return current?.runId === runId && current.state === state && current.resetAt === resetAt;
  };
  if (state === "waiting") return <div className="wsd-wait" data-wait-phase="rate-limit">
    <div className="wsd-wait-line"><span className="wsd-wait-dot" aria-hidden="true" />
      <span role="status">{due ? t("ws.rateLimit.checking") : t("ws.rateLimit.until", { time })}</span>
      <button type="button" className="hs-btn sec wsd-wait-stop" disabled={disabled || pausing || workspace.conversation.state !== "running"} onClick={async () => {
        if (!currentRun()) return;
        setPausing(true);
        try { await model.pauseRateLimit(runId); } finally { setPausing(false); }
      }}>{t("ws.rateLimit.pause")}</button>
    </div>
  </div>;
  const blocked = state === "blocked";
  return <div className={blocked ? "wsd-wait-failure" : "wsd-wait"} data-rate-limit-state={state}
    data-pill-target={blocked ? "blocked" : undefined}>
    <div className={blocked ? "wsd-wait-failure-line" : "wsd-wait-line"}>
      <p role="status">{state === "blocked" && !due ? t("ws.rateLimit.blockedUntil", { time }) : t(`ws.rateLimit.${state}`, { time })}</p>
      {canResume ? <button type="button" className="hs-btn sec" disabled={disabled || !due}
        onClick={() => { if (currentRun() && (deadline === null || deadline <= Date.now())) void model.send(true); }}>
        {t(state === "blocked" ? "ws.wait.action.retry" : "ws.resume.action")}</button> : null}
      {onConnection ? <button type="button" className="hs-btn sec" disabled={disabled}
        onClick={() => { if (currentRun()) onConnection(); }}>{t("ws.wait.action.change-connection")}</button> : null}
      {onViewLog ? <button type="button" className="hs-btn ghost" onClick={onViewLog}>{t("ws.trace.log")}</button> : null}
    </div>
  </div>;
}

function useClaudeReset(outcome: ClaudeOutcome | null): number | null {
  const [, wake] = useState(0);
  const resetAt = currentClaudeReset(outcome, Date.now());
  useEffect(() => {
    if (resetAt === null) return;
    const timer = setTimeout(() => wake(value => value + 1), Math.max(0, resetAt - Date.now()));
    return () => clearTimeout(timer);
  }, [resetAt]);
  return resetAt;
}

const ADMISSION_FAILURE = {
  agy_controlled_permission_cancelled: { kind: "agy-controlled-permission-cancelled", message: "ws.wait.agyControlledPermission" },
  agy_permission_cancelled: { kind: "agy-permission-cancelled", message: "ws.wait.agyPermissionCancelled" },
  agy_resource_out_of_scope: { kind: "agy-resource-out-of-scope", message: "ws.wait.agyResourceOutOfScope" },
  agy_native_tool_forbidden: { kind: "agy-native-tool-forbidden", message: "ws.wait.agyNativeToolForbidden" },
  agy_native_scheduler_forbidden: { kind: "agy-native-scheduler-forbidden", message: "ws.wait.agyNativeSchedulerForbidden" },
  copilot_paused: { kind: "copilot-paused", message: "ws.wait.copilotPaused" },
  prompt_reference_refused: { kind: "native-reference-refused", message: "ws.wait.nativeReferenceRefused" },
  instruction_import_unverified: { kind: "instruction-import-unverified", message: "ws.wait.instructionImportUnverified" },
} as const;

export function WorkspaceWaiting({ model, t, name, runtime, disabled, onSettings, onViewLog, showLiveTrace = true, mascot = false, rateLimit, locale }: { model: WorkspaceDevModel; t: T; name: string; runtime: string; disabled: boolean; onSettings(action: TimingAction): void; onViewLog?: (report: RuntimeStageReport) => void; showLiveTrace?: boolean; rateLimit?: WorkspaceRateLimit | null; locale?: string; /** Main Hara only: show the 24px mascot face as the status mark. */ mascot?: boolean }) {
  const { view, w, report, reports, derived, folderWaiting, requestPending, nativeOrigin } = useWaiting(model);
  const trace = useWorkspaceLiveTrace(model);
  const claude = !disabled ? currentClaudeOutcome(view, reports, model.supportsClaudeOutcome?.() === true, requestPending) : null;
  const claudeReset = useClaudeReset(claude);
  const admission = !disabled ? currentRuntimeAdmission(view, reports, model.supportsRuntimeAdmissionReasons?.() === true, requestPending) : null;
  const failureReport = admission?.report ?? claude?.report ?? report;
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
    else if (action === "verify") void model.verifyPending(); else if (action === "retry") {
      if (claude) {
        const latest = currentClaudeOutcome(model.getSnapshot(), model.runtimeStageReports(), model.supportsClaudeOutcome(), false);
        if (latest?.report.attemptId !== claude.report.attemptId || currentClaudeReset(latest, Date.now()) !== null) return;
      } else if (cooldown > 0) return;
      void model.send(true);
    }
    else if (action === "new-session") setNewSession(true); else onSettings(action); };
  const selectedAgent = w.agents?.find(agent => agent.agentId === w.selectedAgentId);
  const canUseAgent = Boolean(w.connections?.defaultConnectionId) || canUseWorkspaceAgent(selectedAgent, false, model.supportsNativeZeroConnection?.() === true);
  if (rateLimit) return <WorkspaceRateLimitStatus key={`${rateLimit.runId}:${rateLimit.state}:${rateLimit.resetAt}`} rate={rateLimit}
    workspace={w} model={model} t={t} locale={locale} disabled={disabled || view.loading}
    canResume={canUseAgent && !busy && !requestPending && !view.runtimeBlocked && w.conversation.resumeAdmission?.allowed === true}
    onConnection={rateLimit.state === "blocked" && !requestPending ? () => onSettings("change-connection") : undefined}
    onViewLog={report && onViewLog ? () => onViewLog(report) : undefined} />;
  if (trace && !disabled && busy && !view.pendingUnknown && trace.phase !== "settled"
    && (showLiveTrace || trace.phase === "thinking" && trace.reasoningSummary)) return <WorkspaceTraceStatus key={trace.report.attemptId}
    trace={trace} t={t} waitingForFolder={folderWaiting} canStop={canStop} stop={() => act("stop")} agents={w.agents} />;
  const provider = currentProviderFailure(w.conversation, model.supportsProviderOutcome?.() === true, requestPending);
  const failure = !requestPending && compactFailureHandled(w.conversation, report, Boolean(admission || claude || provider), nativeOrigin);
  const failureKind = waitFailureKind(report);
  const canRetry = !busy && !view.pendingUnknown && !view.runtimeBlocked && w.conversation.resumeAdmission?.allowed === true;
  const providerAction = provider && (["subscription", "subscription_or_billing", "billing", "auth", "invalid_request"].includes(provider.kind)
    ? "change-connection" : canRetry && (provider.retryable || provider.kind === "unknown") ? "retry" : provider.kind === "network" ? "proxy-settings" : null);
  const platform = model.runtimePlatform?.();
  const canSwitchPermission = selectedAgent?.state === "active" && selectedAgent.permissionTier === "controlled"
    && model.supportsRuntimePermissions?.() === true && platform?.writeProtection === "seatbelt"
    && platform.permissionTiers.includes("full-protected");
  const admissionAction = !claude && !provider ? runtimeAdmissionAction(selectedAgent?.kind === "main", report, admission?.reason, failureKind, canSwitchPermission) : null;
  const action = admissionAction ?? (admission ? null : claude ? canRetry && (claude.retryable || claude.reason === "host_login_required") ? "retry" : null
    : provider ? providerAction : failureKind === "runtime_failed" && canRetry ? "retry"
    : failureActions(failureKind, { canRetry, canNewSession: canNew, contextFull: w.conversation.nativeSession?.status === "new_session_required" })[0]);
  const phaseText = folderWaiting ? t("ws.folderAccess.waiting") : derived.phase === "spawn" ? t("ws.trace.starting")
    : t(`ws.wait.${derived.phase}` as Parameters<T>[0], { name: friendlyTool(derived.activity?.toolName ?? null, t) });
  return <>
    {failure ? <div className="wsd-wait-failure" data-wait-failure={admission ? ADMISSION_FAILURE[admission.reason].kind : claude ? "claude" : provider?.kind ?? failureKind}>
      <div className="wsd-wait-failure-line">
        <p role="alert">{admission ? t(ADMISSION_FAILURE[admission.reason].message, { engine: admission.engine }) : claude ? t(`ws.wait.claude.${claude.reason}`, { command: "claude auth login" }) : provider ? t(`ws.wait.provider.${provider.kind}`) : failureKind ? t(`ws.wait.failure.${failureKind}`) : null}</p>
        {action ? <button type="button" className="hs-btn sec" disabled={disabled || action === "retry" && (claude ? claudeReset !== null : cooldown > 0)}
          onClick={() => act(action)}>{t(`ws.wait.action.${action}`)}</button> : null}
        {failureReport && onViewLog ? <button type="button" className="hs-btn ghost" onClick={() => onViewLog(failureReport)}>{t("ws.trace.log")}</button> : null}
      </div>
      {!admission && claudeReset !== null ? <small data-claude-reset-time>{t("ws.wait.claude.reset", {
        time: localInteractionTime(new Date(claudeReset).toISOString(), locale),
      })}</small> : null}
      {!admission && !claude && cooldown > 0 ? <small>{t("ws.runtimeDiagnostic.cooldown", { seconds: Math.ceil(cooldown / 1000) })}</small> : null}
    </div> : derived.visible || busy ? <div className="wsd-wait" data-wait-phase={derived.phase}>
      <div className="wsd-wait-line">{mascot ? <HaraMascot state={mascotStateForWaitPhase(derived.phase)} variant="face" size={24} decorative /> : <span className="wsd-wait-dot" aria-hidden="true" />}<span role="status">{name} · {phaseText}</span>
        {derived.phase === "unknown" ? <button type="button" className="hs-btn sec" disabled={disabled} onClick={() => act("verify")}>{t("ws.wait.action.verify")}</button> : null}
        {busy ? <button type="button" className={"hs-btn sec wsd-wait-stop" + (["silent", "no_first"].includes(derived.hint ?? "") ? " is-emphasized" : "")} onClick={() => act("stop")} disabled={!canStop}>{t("ws.wait.action.stop")}</button> : null}
      </div>
      {derived.hint ? <p className="wsd-wait-hint" role="status">{t(derived.hint === "spawn_slow" ? "ws.trace.starting" : `ws.wait.hint.${derived.hint}`, { runtime })}
        {derived.hint === "long_history" && canNew ? <> <button type="button" className="hs-btn ghost" disabled={disabled} onClick={() => act("new-session")}>{t("ws.wait.action.new-session")}</button></> : null}</p> : null}
    </div> : null}
    <dialog className="wsd-wait-dialog" ref={dialog} onCancel={() => setNewSession(false)} onClose={() => setNewSession(false)} aria-label={t("ws.wait.newSessionTitle")}>
      <h3>{t("ws.wait.newSessionTitle")}</h3><p>{t("ws.wait.newSessionBusy")}</p><div className="wsd-wait-actions">
        {!busy ? <button type="button" className="hs-btn pri" disabled={disabled || view.sending || view.pendingUnknown} onClick={() => { setNewSession(false); void model.newNativeSession(); }}>{t("ws.wait.action.new-session")}</button> : null}
        <button type="button" className="hs-btn ghost" onClick={() => setNewSession(false)}>{t("ws.wait.close")}</button></div>
    </dialog>
  </>;
}
