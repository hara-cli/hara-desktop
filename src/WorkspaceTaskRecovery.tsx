import type { RuntimeStageReport } from "./runtime-stage-events";
import { WorkspaceToolFailureDetails, WorkspaceToolRecoveryOptions, workspaceQuestionText } from "./WorkspaceUserQuestion";
import { workspaceQuestionDetails, type WorkspaceQuestionDecision } from "./workspace-question-details";
import { WorkspaceRuntimeVersion } from "./WorkspaceRuntimeVersion";
import type { RuntimeVersionBinding } from "./runtime-version-drift";
import type { Key, makeT } from "./i18n";
import { useEffect, useState, type ReactNode } from "react";
import { copyRuntimeDiagnostic, RUNTIME_FAILURE_MARKER, retryRuntimeFailure, runtimeCooldownRemaining, runtimeDiagnosticSummary, runtimeLoginCommand, type RuntimeFailureDiagnostic } from "./runtime-failure";
import type { WorkspaceDevSnapshot } from "./workspace-dev-state";
import { connectionRecoveryReason, nativeSessionOriginAttempt, runtimeTurnFailure, workspaceConversationReplying, workspaceRecoveryPromptVisible, workspaceRecoveryState } from "./workspace-resume";

export function WorkspaceTaskActivity({ conversation, name, t, children }: {
  conversation: WorkspaceDevSnapshot["conversation"]; name: string; t: ReturnType<typeof makeT>; children?: ReactNode;
}) {
  if (!workspaceConversationReplying(conversation)) return null;
  return <div className="wsd-typing" role="status">{children}<span>{t(conversation.state === "draining" ? "ws.draining" : "ws.replying", { name })}</span><i /><i /><i /></div>;
}

const BUILT_IN_RECOVERY: Record<string, Key> = {
  "the model returned an empty response after retrying": "ws.resume.builtIn.empty",
  "the task stopped before completion": "ws.resume.builtIn.stopped",
  "workspace execution failed": "ws.resume.builtIn.stopped",
  "required user input is missing": "ws.resume.builtIn.missingInput",
  "hara paused repeated tool work that was not producing durable progress": "ws.resume.builtIn.noProgress",
  "native context limit reached. open a new session to continue.": "ws.native.limitBody",
};

function recoveryDetail(text: string, t: ReturnType<typeof makeT>): string {
  const fixed = BUILT_IN_RECOVERY[text.trim().toLowerCase()];
  return fixed ? t(fixed) : workspaceQuestionText(t, { reason: "tool_problem", question: text });
}

function RuntimeFailureDetails({ diagnostic, t, stages }: { diagnostic: RuntimeFailureDiagnostic; t: ReturnType<typeof makeT>; stages?: RuntimeStageReport[] }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "copyFailed">("idle");
  const summary = runtimeDiagnosticSummary(diagnostic, t, stages);
  return <details className="wsd-runtime-diagnostic" data-runtime-diagnostic="true">
    <summary>{t("ws.wait.technicalDetails")}</summary>
    <dl>
      <div><dt>{t("ws.runtimeDiagnostic.runtime")}</dt><dd>{diagnostic.runtime}</dd></div>
      {diagnostic.version ? <div><dt>{t("ws.runtimeDiagnostic.version")}</dt><dd>{diagnostic.version}</dd></div> : null}
      {diagnostic.rpcMethod ? <div><dt>{t("ws.runtimeDiagnostic.rpcMethod")}</dt><dd>{diagnostic.rpcMethod}</dd></div> : null}
    </dl>
    <button type="button" className="hs-btn sec" onClick={async () => {
      const clipboard = globalThis.navigator?.clipboard;
      setCopyState(await copyRuntimeDiagnostic(summary, clipboard ? value => clipboard.writeText(value) : undefined));
    }}>{t("ws.runtimeDiagnostic.copy")}</button>
    {copyState !== "idle" ? <p role="status">{t(`ws.runtimeDiagnostic.${copyState}`)}</p> : null}
  </details>;
}

function RuntimeFailureRetry({ diagnostic, disabled, t, onContinue, label }: {
  diagnostic: RuntimeFailureDiagnostic; disabled: boolean; t: ReturnType<typeof makeT>; onContinue(): void; label?: string;
}) {
  const [now, setNow] = useState(Date.now);
  const remaining = runtimeCooldownRemaining(diagnostic, now);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(remaining, 1000));
    return () => clearTimeout(timer);
  }, [diagnostic.retryAtMs, remaining, now]);
  return <>{remaining > 0 ? <p role="status" data-runtime-cooldown="true">{t("ws.runtimeDiagnostic.cooldown", { seconds: Math.ceil(remaining / 1000) })}</p> : null}
    <button type="button" className="hs-btn pri" data-recovery-retry="true" onClick={() => retryRuntimeFailure(diagnostic, disabled, onContinue)} disabled={disabled || remaining > 0}>{label ?? t("ws.resume.retry")}</button></>;
}

export function WorkspaceTaskRecovery({ conversation, t, disabled, continueDisabled = false, dismissedIdentity = null, runtimeId, loginSource, runtimeVersion, runtimeStages, runtimeUpdate = null, onConfirmUpdate, onContinue, onRepair, onDismiss, onLogin, onRescan, onRuntimeSettings, onNewSession, onAnswerRecovery, onDecide }: {
  conversation: WorkspaceDevSnapshot["conversation"]; t: ReturnType<typeof makeT>; disabled: boolean; continueDisabled?: boolean;
  dismissedIdentity?: string | null; runtimeId?: string; loginSource?: "host" | "isolated"; onContinue(): void; onRepair(): void; onDismiss?(): void;
  runtimeStages?: RuntimeStageReport[];   runtimeVersion?: RuntimeVersionBinding | null; onLogin?(): void; onRescan?(): void; onRuntimeSettings?(): void;
  onNewSession?(): void;
  onAnswerRecovery?(questionId: string): void;
  onDecide?(questionId: string, decision: WorkspaceQuestionDecision): void;
  /** Core runtime-form: the bound engine's file was updated and needs one confirmation before it runs again. */
  runtimeUpdate?: { engine: string; version: string | null } | null; onConfirmUpdate?(): void;
}) {
  if (!workspaceRecoveryPromptVisible(conversation, dismissedIdentity)) return null;
  const retainedQuestion = conversation.recoveryQuestion;
  const retainedDetails = workspaceQuestionDetails(retainedQuestion);
  const toolFailure = retainedDetails.failures.length > 0 || retainedDetails.outcomeUnknown;
  if (retainedQuestion && (retainedQuestion.canContinue !== true || toolFailure)) {
    const structured = retainedQuestion.reason === "tool_problem" && toolFailure;
    return <section className="wsd-resume" aria-labelledby="workspace-recovery-title" data-recovery="question" data-pill-target={structured ? "blocked" : "question"}>
      <strong id="workspace-recovery-title">{structured ? t(retainedDetails.headingTarget ? "ws.question.failureFor" : "ws.question.failureHeading", { name: retainedDetails.headingTarget ?? "" }) : t("ws.resume.questionTitle")}</strong>
      <p>{t(`ws.question.template.${retainedQuestion.reason}`)}</p>
      {structured ? <WorkspaceToolFailureDetails details={retainedDetails} t={t} /> : null}
      {retainedDetails.outcomeUnknown && !retainedDetails.failures.length ? <p role="status">{t("ws.question.outcome.unknown")}</p> : null}
      {structured && onDecide && retainedDetails.choices.length > 0 ? <WorkspaceToolRecoveryOptions details={retainedDetails} t={t}
        disabled={disabled || continueDisabled || conversation.resumeAdmission?.allowed === false || Boolean(connectionRecoveryReason(conversation))}
        choose={action => onDecide(retainedQuestion.id, { kind: "tool_problem", action })} /> : null}
      <div className="wsd-resume-actions">
        {structured && retainedQuestion.canContinue && !retainedDetails.outcomeUnknown && !retainedDetails.choices.length ? <button type="button" className="hs-btn sec"
          disabled={disabled || continueDisabled || conversation.resumeAdmission?.allowed === false || Boolean(connectionRecoveryReason(conversation))}
          onClick={onContinue}>{t("ws.resume.action")}</button> : null}
        {retainedQuestion.reason === "tool_problem" && onAnswerRecovery ? <button type="button" className="hs-btn pri"
          disabled={disabled || continueDisabled} onClick={() => onAnswerRecovery(retainedQuestion.id)}>{t("ws.resume.answerQuestion")}</button> : null}
        {onDismiss ? <button type="button" className="hs-btn ghost" data-recovery-dismiss="true" onClick={onDismiss}
          disabled={disabled}>{t("ws.resume.dismiss")}</button> : null}
      </div>
    </section>;
  }
  if (nativeSessionOriginAttempt(conversation, runtimeStages ?? [])) {
    const detail = typeof conversation.blockReason === "string" ? conversation.blockReason.trim() : "";
    return <section className="wsd-resume"
      aria-labelledby="workspace-recovery-title" data-recovery="native-origin">
      <strong id="workspace-recovery-title">{t("ws.native.recoveryTitle")}</strong>
      <p role="alert">{detail || t("ws.native.newHint")}</p>
      <div className="wsd-resume-actions">{onNewSession
        ? <button type="button" className="hs-btn pri" data-new-native-session="true" onClick={onNewSession} disabled={disabled}>{t("ws.native.new")}</button>
        : <p>{t("ws.native.updateRequired")}</p>}</div>
    </section>;
  }
  const contextFull = conversation.nativeSession?.status === "new_session_required";
  const resumeFailed = conversation.nativeSession?.status === "recovery_needed" || /\bcodex_resume_failed_history_preserved\b/.test(conversation.blockReason ?? "");
  const nativeFailure = runtimeTurnFailure(conversation.blockReason, runtimeId);
  const restoreDiagnostic = !contextFull && resumeFailed ? nativeFailure?.diagnostic : undefined;
  // Only a known pre-turn restore timeout offers retry of the retained thread. Unknown delivery,
  // invalid confinement, old opaque failures and context limits keep the explicit new-session exit.
  const nativeScope = `${conversation.sessionId ?? ""}:${conversation.runId ?? ""}:${JSON.stringify(restoreDiagnostic)}`;
  const nativeAdmissionReason = connectionRecoveryReason({ ...conversation, state: workspaceRecoveryState(conversation) });
  const retryRestore = restoreDiagnostic?.runtime === "codex" && restoreDiagnostic.kind === "timeout"
    && restoreDiagnostic.rpcMethod === "thread/resume";
  if (contextFull || resumeFailed) return <section className="wsd-resume" aria-labelledby="workspace-recovery-title" data-recovery="native-session">
    <strong id="workspace-recovery-title">{t(contextFull ? "ws.native.limitTitle" : "ws.native.recoveryTitle")}</strong>
    <p role="status">{t(contextFull ? "ws.native.limitBody" : "ws.native.recoveryBody")}</p>
    {restoreDiagnostic ? <>
      <p role="alert" data-native-failure-kind={restoreDiagnostic.kind}>{t(retryRestore ? "ws.native.restoreTimeout" : `ws.resume.runtime.${restoreDiagnostic.kind}.body`,
        { seconds: (restoreDiagnostic.rpcTimeoutMs ?? 0) / 1000 })}</p>
      <RuntimeFailureDetails key={nativeScope} diagnostic={restoreDiagnostic} t={t} stages={runtimeStages} />
    </> : null}
    {conversation.resumeAdmission?.allowed === false ? <p>{t(nativeAdmissionReason ? `ws.resume.${nativeAdmissionReason}` : "ws.resume.budget")}</p> : null}
    <p>{t("ws.native.newHint")}</p>
    <div className="wsd-resume-actions">{retryRestore && restoreDiagnostic ? <RuntimeFailureRetry key={nativeScope} diagnostic={restoreDiagnostic} t={t}
      label={t("ws.native.retryRestore")} onContinue={onContinue}
      disabled={disabled || continueDisabled || ["running", "draining"].includes(conversation.state) || conversation.resumeAdmission?.allowed === false} /> : null}{onNewSession ? <button type="button" className="hs-btn sec" data-new-native-session="true" onClick={onNewSession}
      disabled={disabled || ["running", "draining"].includes(conversation.state)}>{t("ws.native.new")}</button> : <p>{t("ws.native.updateRequired")}</p>}</div>
  </section>;
  const state = workspaceRecoveryState(conversation);
  const reason = connectionRecoveryReason({ ...conversation, state });
  const runtime = reason ? null : nativeFailure;
  const finishing = ["running", "draining"].includes(conversation.state);
  const failed = [conversation.state, conversation.taskState].some(value => value === "error" || value === "failed");
  const diagnostic = runtime?.diagnostic;
  const piConnection = (diagnostic?.runtime ?? runtimeId) === "pi";
  const scope = `${conversation.sessionId ?? ""}:${conversation.taskId ?? ""}:${conversation.runId ?? ""}:${runtimeId ?? ""}:${JSON.stringify(diagnostic)}`;
  const detail = typeof conversation.blockReason === "string" && conversation.blockReason.trim() && !conversation.blockReason.includes(RUNTIME_FAILURE_MARKER) ? conversation.blockReason : null;
  const retryDisabled = disabled || continueDisabled || finishing || conversation.resumeAdmission?.allowed === false;
  const authFailure = runtime?.kind === "runtime_auth_required" || runtime?.kind === "runtime_auth_rejected";
  const unavailable = runtime?.kind === "runtime_unavailable" || runtime?.kind === "not_installed";
  const updated = unavailable && runtimeUpdate && onConfirmUpdate ? runtimeUpdate : null;
  const source = diagnostic?.loginSource ?? loginSource;
  const hostOnly = ["kimi", "copilot", "cursor", "grok"].includes(runtime?.runtimeId ?? runtimeId ?? "");
  const versionFailureRuntime = /^(hara|pi|opencode|codex|claude|agy|copilot|cursor|grok) Runtime failed\b/i.exec(detail ?? "")?.[1].toLowerCase();
  const showRuntimeVersion = Boolean(runtime || failed || versionFailureRuntime) && (!runtime || runtime.runtimeId === runtimeId)
    && (!versionFailureRuntime || versionFailureRuntime === runtimeId);
  const dismiss = onDismiss ? <button type="button" className="hs-btn ghost" data-recovery-dismiss="true" onClick={onDismiss} disabled={disabled || finishing}>{t("ws.resume.dismiss")}</button> : null;
  return <section className="wsd-resume" aria-labelledby="workspace-recovery-title" data-recovery={reason ? "connection" : runtime ? "runtime" : "task"} data-failure-kind={runtime?.kind}>
    <strong id="workspace-recovery-title">{updated ? t("ws.rf.recoveryUpdatedTitle", { engine: updated.engine }) : t(reason ? "ws.resume.repairTitle" : runtime ? `ws.resume.runtime.${runtime.kind}.title` : state === "cancelled" ? "ws.resume.cancelled" : "ws.resume.title")}</strong>
    {finishing ? <p role="status" data-recovery-finishing="true">{t("ws.resume.finishing")}</p> : null}
    {reason ? <><p role={failed ? "alert" : "status"}>{t(`ws.resume.${reason}`)}</p><p>{t("ws.resume.repairBody")}</p>
      <div className="wsd-resume-actions"><button type="button" className="hs-btn sec" onClick={onRepair} disabled={disabled}>{t("ws.resume.repairAction")}</button>{dismiss}</div></>
      : <>{runtime || detail || failed ? <p role="alert">{runtime ? t(piConnection && authFailure ? "ws.runtimeDiagnostic.piConnectionAuth" : hostOnly && authFailure ? "ws.runtimeExpansion.loginReuseFailed" : `ws.resume.runtime.${runtime.kind}.body`) : detail ? recoveryDetail(detail, t) : t("ws.resume.failureUnknown")}</p> : null}<p>{t(runtime ? "ws.resume.runtime.body" : "ws.resume.body")}</p>
        {updated ? <p data-runtime-updated="true">{t("ws.rf.recoveryUpdatedBody", { version: updated.version ?? "" })}</p> : null}
        {runtime ? <p>{t(updated ? "ws.rf.noAutoSwitch" : "ws.resume.runtime.explicit")}</p> : null}
        {diagnostic?.homeMatchesAccount === false && !piConnection ? <p>{t("ws.runtimeDiagnostic.homeMismatch")}</p> : null}
        {diagnostic && authFailure ? piConnection ? <p data-runtime-connection-guidance="true">{t("ws.runtimeDiagnostic.piConnection")}</p> : !hostOnly ? <p data-runtime-login-guidance="true">{t(source === "host" ? "ws.runtimeDiagnostic.hostLogin" : source === "isolated" ? "ws.runtimeDiagnostic.privateLogin" : "ws.runtimeDiagnostic.unknownLogin", { command: runtimeLoginCommand(diagnostic.runtime) })}</p> : null : null}
        {diagnostic ? <RuntimeFailureDetails key={scope} diagnostic={diagnostic} t={t} stages={runtimeStages} /> : null}
        {showRuntimeVersion ? <WorkspaceRuntimeVersion runtimeId={runtimeId} binding={runtimeVersion} t={t} /> : null}
        {conversation.resumeAdmission?.allowed === false ? <p>{t("ws.resume.budget")}</p> : null}
        <div className="wsd-resume-actions">
          {diagnostic ? <RuntimeFailureRetry key={scope} diagnostic={diagnostic} t={t} disabled={retryDisabled} onContinue={onContinue} />
            : <button type="button" className={runtime ? "hs-btn pri" : "hs-btn sec"} data-recovery-retry={runtime ? "true" : undefined} onClick={onContinue} disabled={retryDisabled}>{t(runtime ? "ws.resume.retry" : "ws.resume.action")}</button>}
          {authFailure && piConnection ? <button type="button" className="hs-btn sec" onClick={onRepair} disabled={disabled}>{t("ws.resume.repairAction")}</button> : authFailure && !hostOnly && source !== "host" && (!diagnostic || source === "isolated") ? <button type="button" className="hs-btn sec" onClick={onLogin ?? onRepair} disabled={disabled}>{t(runtime?.runtimeId === "codex" ? "ws.resume.codexLogin" : "ws.resume.runtimeLogin")}</button> : null}
          {updated ? <button type="button" className="hs-btn pri" data-runtime-confirm-update="true" onClick={onConfirmUpdate} disabled={disabled || finishing}>{t("ws.rf.recoveryConfirm")}</button> : null}
          {unavailable ? <>{onRescan ? <button type="button" className="hs-btn sec" onClick={onRescan} disabled={disabled || finishing}>{t("ws.runtimeAccess.rescan")}</button> : null}
            {onRuntimeSettings ? <button type="button" className="hs-btn ghost" onClick={onRuntimeSettings} disabled={disabled}>{t("ws.runtimeAccess.install")}</button> : null}</> : null}
          {diagnostic && !unavailable && onRuntimeSettings ? <button type="button" className="hs-btn ghost" onClick={onRuntimeSettings} disabled={disabled}>{t("ws.runtimeDiagnostic.settings")}</button> : null}
          {dismiss}
        </div></>}
  </section>;
}
