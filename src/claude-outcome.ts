import type { RuntimeStageReport } from "./runtime-stage-events";
import type { WorkspaceDevView } from "./workspace-dev-state";
import { currentWaitReport } from "./wait-timing.ts";

export const CLAUDE_OUTCOME_CAPABILITY = "workspace.runtime.claude-outcome.v1";
const RESET_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

const REASONS = {
  host_login_required: "auth",
  credentials_rejected: "auth",
  account_action_required: "auth",
  billing_blocked: "billing",
  usage_credits_required: "billing",
  usage_window_exhausted: "rate_limited",
  rate_limit: "rate_limited",
  model_unavailable: "invalid_request",
  invalid_request: "invalid_request",
  api_timeout: "timeout",
  overloaded: "server",
  server_error: "server",
} as const;
const FIELDS = new Set(["runtime", "loginSource", "runId", "attemptId", "kind", "reason", "httpStatus", "retryable", "resetAtMs"]);

type ClaudeReason = keyof typeof REASONS;
export type ClaudeOutcome = {
  report: RuntimeStageReport;
  reason: ClaudeReason;
  retryable: boolean;
  resetAtMs?: number;
};

export function currentClaudeOutcome(view: WorkspaceDevView, reports: readonly RuntimeStageReport[], supported: boolean, requestPending: boolean): ClaudeOutcome | null {
  const w = view.workspace;
  if (!supported || !w || view.loading || view.runtimeChanging || view.freshTask || view.sending || view.pendingUnknown || requestPending
    || w.syntheticOnly !== false || w.executionMode !== "workspace") return null;

  const c = w.conversation;
  const report = currentWaitReport(c, reports, null);
  const agent = w.agents.find(row => row.agentId === w.selectedAgentId);
  if (agent?.runtime.id !== "claude" || agent.state !== "active" || !["error", "blocked", "needs_recovery"].includes(c.state)
    || !report || report.runtime.id !== "claude" || !["error", "blocked"].includes(report.state)
    || report.workspaceId !== w.workspaceId || report.resourceGeneration !== w.resourceGeneration || report.agentId !== agent.agentId
    || report.sessionId !== c.sessionId || report.runId !== c.runId) return null;

  const dto = c.runtimeProviderOutcome;
  if (!dto || typeof dto !== "object" || Array.isArray(dto) || Object.keys(dto).some(key => !FIELDS.has(key))) return null;
  const { runtime, loginSource, runId, attemptId, kind, reason, httpStatus, retryable, resetAtMs } = dto as Record<string, unknown>;
  if (runtime !== "claude" || (loginSource !== "host" && loginSource !== "isolated")
    || typeof runId !== "string" || !UUID.test(runId) || runId !== report.runId
    || typeof attemptId !== "string" || !UUID.test(attemptId) || attemptId !== report.attemptId
    || typeof reason !== "string" || !Object.hasOwn(REASONS, reason) || kind !== REASONS[reason as ClaudeReason]
    || loginSource !== report.runtime.loginSource || (reason === "host_login_required" && loginSource !== "host")
    || typeof retryable !== "boolean"
    || !(httpStatus === null || typeof httpStatus === "number" && Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599)
    || (resetAtMs !== undefined && !(kind === "rate_limited" && typeof resetAtMs === "number" && Number.isSafeInteger(resetAtMs) && resetAtMs > 0))) return null;

  return { report, reason: reason as ClaudeReason, retryable, ...(typeof resetAtMs === "number" ? { resetAtMs } : {}) };
}

export function currentClaudeReset(outcome: ClaudeOutcome | null, now: number): number | null {
  const resetAt = outcome?.resetAtMs;
  return resetAt !== undefined && resetAt > now && resetAt - now <= RESET_WINDOW_MS ? resetAt : null;
}
