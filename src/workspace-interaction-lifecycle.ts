export const INTERACTION_LIFECYCLE = "workspace.interaction-lifecycle.v1";
export const QUESTION_WITHDRAWAL_CAPABILITY = "workspace.question-withdrawal.v1";

const identifier = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,128}$/u.test(value);
export function interactionInstant(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value)) return;
  const ms = Date.parse(value);
  if (Number.isFinite(ms) && new Date(ms).toISOString() === (value.length === 20 ? value.replace("Z", ".000Z") : value)) return value;
}
export function localInteractionTime(value: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
export function localInteractionClock(value: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
}

type PermissionOutcome = "allowed" | "declined" | "expired" | "aborted";
type QuestionOutcome = "run_ended" | "aborted" | "superseded";
export type ClosedInteraction = { requestId: string; runId: string; agentId?: string } & (
  { kind: "permission"; requestedAt: string; expiresAt: string; endedAt: string; outcome: PermissionOutcome }
  | { kind: "ask_user_question"; taskId: string; outcome: QuestionOutcome }
  | { kind: "ask_user_question"; taskId: string; outcome: "withdrawn"; afterMessageId: string; afterMessageAt: string }
);
export function closedInteractions(value: unknown, members?: readonly string[], allowWithdrawal = false): ClosedInteraction[] {
  if (!Array.isArray(value)) return [];
  const result = new Map<string, ClosedInteraction>();
  for (const item of value.slice(-128)) {
    if (!item || typeof item !== "object" || !identifier(item.requestId) || !identifier(item.runId)) continue;
    if (members && (!identifier(item.agentId) || !members.includes(item.agentId))) continue;
    const base = { requestId: item.requestId, runId: item.runId, ...(members ? { agentId: item.agentId as string } : {}) };
    if (item.kind === "permission") {
      const { outcome } = item;
      if (outcome !== "allowed" && outcome !== "declined" && outcome !== "expired" && outcome !== "aborted") continue;
      const requestedAt = interactionInstant(item.requestedAt), expiresAt = interactionInstant(item.expiresAt), endedAt = interactionInstant(item.endedAt);
      if (!requestedAt || !expiresAt || !endedAt || Date.parse(expiresAt) <= Date.parse(requestedAt) || Date.parse(endedAt) < Date.parse(requestedAt)) continue;
      result.set(base.requestId, { ...base, kind: "permission", outcome, requestedAt, expiresAt, endedAt });
    } else if (item.kind === "ask_user_question" && identifier(item.taskId)) {
      const { outcome } = item;
      if (outcome === "run_ended" || outcome === "aborted" || outcome === "superseded")
        result.set(base.requestId, { ...base, kind: "ask_user_question", taskId: item.taskId, outcome });
      if (outcome === "withdrawn" && allowWithdrawal && !members && identifier(item.afterMessageId)
        && item.afterMessageId !== base.requestId) {
        const afterMessageAt = interactionInstant(item.afterMessageAt);
        if (afterMessageAt) result.set(base.requestId, { ...base, kind: "ask_user_question", taskId: item.taskId,
          outcome, afterMessageId: item.afterMessageId, afterMessageAt });
      }
    }
  }
  return [...result.values()];
}

/** Display only the current run's receipts. Keep the unfiltered list for stale-answer guards. */
export function currentRunClosedInteractions(rows: readonly ClosedInteraction[], runId: string | null | undefined): ClosedInteraction[] {
  return runId ? rows.filter(row => row.runId === runId) : [];
}

export function approvalExpired(card: { expiresAt: string }, now = Date.now()): boolean {
  return Date.parse(card.expiresAt) <= now;
}
