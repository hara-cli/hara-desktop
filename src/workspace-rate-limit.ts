import { interactionInstant } from "./workspace-interaction-lifecycle.ts";

export const RATE_LIMIT_WAIT_CAPABILITY = "workspace.rate-limit-wait.v1";

const states = ["waiting", "blocked", "paused", "interrupted", "missed"] as const;
export type WorkspaceRateLimit = {
  runId: string;
  resetAt: string | null;
  waitedOnce: boolean;
  state: typeof states[number];
};

export function readRateLimit(value: unknown, runId: string | null): WorkspaceRateLimit | null {
  if (!runId || !value || typeof value !== "object") return null;
  const row = value as Partial<WorkspaceRateLimit>;
  const resetAt = row.resetAt === null ? null : interactionInstant(row.resetAt);
  if (row.runId !== runId || row.state === undefined || !states.includes(row.state)
    || typeof row.waitedOnce !== "boolean" || resetAt === undefined
    || row.state !== "blocked" && (!resetAt || !row.waitedOnce)) return null;
  return { runId, resetAt, waitedOnce: row.waitedOnce, state: row.state };
}
