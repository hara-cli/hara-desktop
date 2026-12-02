import { parseRuntimeFailure, RUNTIME_FAILURE_KINDS, RUNTIME_FAILURE_MARKER, type RuntimeFailureKind, type RuntimeFailureDiagnostic } from "./runtime-failure.ts";
import { currentWaitReport } from "./wait-timing.ts";
import type { RuntimeStageReport } from "./runtime-stage-events.ts";
import type { WorkspaceDevSnapshot } from "./workspace-dev-state";
type Conversation = WorkspaceDevSnapshot["conversation"];
const STOPPED_TASKS = new Set(["blocked", "error", "failed", "paused", "awaiting_user", "awaiting_review", "completed", "cancelled", "interrupted"]);
/** A physical request can still be draining after the task has stopped. Keep that transport lock,
 * but never describe its cleanup as a colleague still composing a reply. */
export function workspaceConversationReplying(conversation: Conversation): boolean {
  return !conversation.pendingQuestion && ["running", "draining"].includes(conversation.state) && !STOPPED_TASKS.has(conversation.taskState ?? "");
}
export function workspaceRecoveryState(conversation: Conversation): string {
  if (["blocked", "error", "failed"].includes(conversation.taskState ?? "")) return "blocked";
  if (conversation.taskState === "paused" && ["running", "draining"].includes(conversation.state)) return "blocked";
  return ["error", "failed"].includes(conversation.state) ? "blocked" : conversation.state;
}
export const CONNECTION_RECOVERY_REASONS = ["connection_model_unavailable", "connection_auth_required", "connection_quota_exhausted", "connection_region_unavailable", "connection_recovery_unavailable"] as const;
export type ConnectionRecoveryReason = typeof CONNECTION_RECOVERY_REASONS[number];

const nativeRuntime = (id: string | undefined): boolean => ["pi", "codex", "claude", "opencode", "gemini", "kimi", "copilot", "cursor", "grok"].includes(id ?? "");
export type RuntimeTurnFailure = RuntimeFailureKind | "command_failed" | "runtime_unavailable";
/** New Core supplies allowlisted codes. Legacy native errors are mapped without displaying stderr. */
export function runtimeTurnFailure(blockReason: string | null | undefined, runtimeId?: string): { kind: RuntimeTurnFailure; runtimeId: string; diagnostic?: RuntimeFailureDiagnostic } | null {
  const text = blockReason?.trim() ?? "";
  if (text.includes(RUNTIME_FAILURE_MARKER)) {
    const diagnostic = parseRuntimeFailure(text, runtimeId);
    return diagnostic ? { kind: diagnostic.kind, runtimeId: diagnostic.runtime, diagnostic }
      : nativeRuntime(runtimeId) ? { kind: "runtime_failed", runtimeId: runtimeId! } : null;
  }
  if ((nativeRuntime(runtimeId)) && RUNTIME_FAILURE_KINDS.includes(text as RuntimeFailureKind)) return { kind: text as RuntimeFailureKind, runtimeId: runtimeId! };
  const native = /^(pi|codex|claude|opencode|gemini|kimi|copilot|cursor|grok|registered) Runtime failed \(([a-z0-9_]+)\)/i.exec(text);
  const detected = native?.[1]?.toLowerCase();
  const id = detected === "registered" ? runtimeId : detected ?? runtimeId;
  if (!nativeRuntime(id)) return null;
  const code = native?.[2]?.toLowerCase();
  let kind: RuntimeTurnFailure;
  if (code === "project_not_trusted" || /not inside a trusted directory|--skip-git-repo-check was not specified|not a git repository/i.test(text)) kind = "project_not_trusted";
  else if (["runtime_auth_required", "authentication_required", "auth_required", "not_logged_in", "unauthorized"].includes(code ?? "") || /\b401\b|\bunauthorized\b|not logged in|authentication (?:required|failed)/i.test(text)) kind = "runtime_auth_required";
  else if (code === "command_not_found" || code === "not_installed" || code === "not_registered") kind = "runtime_unavailable";
  else if (code === "spawn_failed") kind = "spawn_failed";
  else if (code === "timeout" || code === "timed_out") kind = "timeout";
  else if (native) kind = "command_failed";
  else return null;
  return { kind, runtimeId: id! };
}

function requestWindowQuota(message: string): boolean {
  return /\b(?:requests?|tokens?).{0,50}\b(?:per|minute|hour|day|second|quota|limit)\b|\b(?:rpm|tpm|rpd|tpd)\b|(?:每.{0,8}(?:秒|分钟|分鐘|小时|小時|天)|请求速率|請求速率)/.test(message);
}

function explicitQuotaExhaustion(message: string): boolean {
  if (/(?:insufficient|exhausted|depleted|not enough).{0,20}(?:credits?|balance|funds)|(?:credits?|balance|funds).{0,30}(?:exhausted|depleted|insufficient|used up|run out)|(?:积分|積分|余额|餘額|余額).{0,12}(?:不足|耗尽|耗盡|用尽|用盡)/.test(message)) return true;
  if (requestWindowQuota(message)) return false;
  return /insufficient\s+(?:account\s+)?(?:quota|allowance)|(?:quota|allowance).{0,20}(?:exhausted|depleted|used up|run out)|(?:exhausted|depleted).{0,20}(?:quota|allowance)|(?:额度|額度|配额|配額).{0,12}(?:不足|耗尽|耗盡|用尽|用盡)/.test(message);
}
export function connectionRecoveryReason(conversation: Pick<WorkspaceDevSnapshot["conversation"], "resumeAdmission" | "blockReason" | "state">): ConnectionRecoveryReason | null {
  const reason = conversation.resumeAdmission?.reason;
  if (CONNECTION_RECOVERY_REASONS.includes(reason as ConnectionRecoveryReason)) return reason as ConnectionRecoveryReason;
  if (conversation.blockReason?.includes(RUNTIME_FAILURE_MARKER)) return null;
  // Older engines have no typed provider admission reason. Only inspect their provider-error prefix.
  const match = /^\[[^\]\r\n]{1,40} error\]\s+(.*)$/s.exec(conversation.blockReason ?? "");
  if (!match || conversation.state !== "blocked") return null;
  // Legacy engines append their own hints; those are not provider evidence of a spent balance.
  const error = match[1]!.split(" — ", 1)[0]!.toLowerCase().replace(/\s+/g, " ");
  if (/^429\b/.test(error) || requestWindowQuota(error)) return explicitQuotaExhaustion(error) ? "connection_quota_exhausted" : null;
  if (/^402\b|(?:insufficient|exhausted|exceeded).{0,20}(?:quota|credit|balance|allowance)|(?:额度|余额).{0,12}(?:不足|耗尽|用尽)/i.test(error)) return "connection_quota_exhausted";
  if (/^401\b|^403\b/.test(error)) return "connection_auth_required";
  if (/^404\b|model.{0,60}(?:does not support|not supported|not found|unsupported)/i.test(error)) return "connection_model_unavailable";
  return null;
}

/** The typed hint applies only to the latest closed Codex attempt in this conversation. */
export function nativeSessionOriginAttempt(conversation: Conversation, reports: readonly RuntimeStageReport[]): string | null {
  const { nativeSessionFailure: value, nativeSession } = conversation;
  if (conversation.state !== "blocked" || conversation.pendingQuestion || conversation.pendingInteractions?.length
    || nativeSession?.runtimeId !== "codex" || nativeSession.status === "empty"
    || !value || typeof value !== "object" || Array.isArray(value)) return null;
  const { kind, runId, attemptId, action } = value as Record<string, unknown>;
  if (kind !== "runtime_session_origin_mismatch" || action !== "new_native_session"
    || typeof runId !== "string" || !runId || runId !== conversation.runId || typeof attemptId !== "string" || !attemptId) return null;
  const report = currentWaitReport(conversation, reports, null);
  return report?.attemptId === attemptId && report.state === "error" && report.runtime.id === "codex"
    && report.events.every(event => event.kind === "queued" || event.kind === "complete") ? attemptId : null;
}

/** Stable identity for one unfinished run so dismiss/clear can suppress its resume card. */
export function workspaceRecoveryIdentity(conversation: Pick<Conversation, "runId" | "taskId" | "sessionId">): string | null {
  if (typeof conversation.runId === "string" && conversation.runId) return `run:${conversation.runId}`;
  if (typeof conversation.taskId === "string" && conversation.taskId) return `task:${conversation.taskId}`;
  if (typeof conversation.sessionId === "string" && conversation.sessionId) return `session:${conversation.sessionId}`;
  return null;
}

/**
 * Soft Dark must not force "continue the original task" after clear / new chat / explicit dismiss.
 * Empty history = cleared or fresh context; a matching dismissed identity = user chose not to resume.
 */
export function workspaceRecoveryPromptVisible(
  conversation: Conversation,
  dismissedIdentity: string | null | undefined = null,
): boolean {
  if (conversation.pendingQuestion) return false;
  const identity = workspaceRecoveryIdentity(conversation);
  if (identity && dismissedIdentity === identity) return false;
  if (conversation.recoveryQuestion) return true;
  const state = workspaceRecoveryState(conversation);
  if (!["needs_recovery", "blocked", "cancelled", "interrupted"].includes(state)) return false;
  if (Array.isArray(conversation.history) && conversation.history.length === 0) return false;
  return true;
}

/** The closed projection authorizes displaying a choice for the currently visible failed run. */
export function connectionRecoveryRun(conversation: WorkspaceDevSnapshot["conversation"] | null | undefined):
  { runId: string; connectionId: string } | null {
  if (!conversation?.runId || conversation.pendingQuestion || conversation.recoveryQuestion
    || ["running", "draining"].includes(conversation.state) || !Number.isSafeInteger(conversation.revision) || conversation.revision < 1)
    return null;
  const value = conversation.connectionRecovery;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { runId, connectionId } = value as Record<string, unknown>;
  return runId === conversation.runId && typeof connectionId === "string" && connectionId
    ? { runId, connectionId } : null;
}
