export const PAUSED_CLOSEOUT_CAPABILITY = "workspace.paused-closeout.v1";

const ACTIONS_BY_REASON = {
  deadline: ["continue", "review"],
  max_rounds: ["continue", "review"],
  task_round_budget: ["continue", "review"],
  no_progress: [null, "continue", "review"],
  strategy_stall: [null, "continue", "review"],
  unattended_token_budget: [null, "continue", "review"],
  repeat_loop: ["review"],
  completion_verification: ["continue", "review"],
  native_prose_only: ["reply", "continue"],
  native_context_limit: ["new_chat"],
  native_resume_timeout: ["retry_load", "new_chat"],
} as const;

type Reason = keyof typeof ACTIONS_BY_REASON;
export type PausedAction = NonNullable<typeof ACTIONS_BY_REASON[Reason][number]>;
export interface PausedCloseout {
  runId: string;
  attemptId: string;
  reason: Reason;
  done: string[];
  artifacts: string[];
  remaining: string[];
  primaryAction: PausedAction | null;
  secondaryActions: PausedAction[];
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const evidence = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 4
  && value.every(text => typeof text === "string" && text.trim().length > 0 && text.length <= 500);

export function readPausedCloseout(value: unknown, runId: string | null): PausedCloseout | null {
  if (!value || typeof value !== "object" || !runId || !uuid.test(runId)) return null;
  const row = value as Record<string, unknown>;
  if (row.runId !== runId || typeof row.attemptId !== "string" || !uuid.test(row.attemptId)
    || typeof row.reason !== "string" || !Object.hasOwn(ACTIONS_BY_REASON, row.reason)
    || !evidence(row.done) || !evidence(row.artifacts) || !evidence(row.remaining)
    || !Array.isArray(row.secondaryActions)) return null;
  const reason = row.reason as Reason;
  const [primary, ...secondary] = ACTIONS_BY_REASON[reason];
  const actual: unknown[] = row.secondaryActions;
  if (row.primaryAction !== primary && !(row.primaryAction === null && (primary === "continue" || primary === "retry_load"))) return null;
  const secondaryActions = secondary.filter(action => action !== "continue" || actual.includes(action));
  if (secondaryActions.length !== actual.length || secondaryActions.some((action, index) => action !== actual[index])) return null;
  return { runId, attemptId: row.attemptId, reason, done: row.done, artifacts: row.artifacts, remaining: row.remaining,
    primaryAction: row.primaryAction === primary ? primary : null, secondaryActions };
}

export function pausedActionAvailable(card: PausedCloseout, action: PausedAction): boolean {
  return card.primaryAction === action || card.secondaryActions.includes(action);
}
