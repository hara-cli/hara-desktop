import { interactionInstant } from "./workspace-interaction-lifecycle.ts";
import { isSafeRuntimeTargetLabel } from "./runtime-stage-events.ts";

export const TOOL_RECOVERY_ACTIONS = ["retry", "retry_all", "change_approach", "check_outcome", "skip_step", "stop"] as const;
export type ToolRecoveryAction = typeof TOOL_RECOVERY_ACTIONS[number];
export type WorkspaceQuestionDecision = { kind: "tool_problem"; action: ToolRecoveryAction }
  | { kind: "continue_with_assumption"; assumption: string };
const AUDITED_TOOLS = ["workspace_read", "workspace_write", "workspace_project_memory", "workspace_context_lookup", "workspace_memory_search", "workspace_folder_request", "workspace_patch", "workspace_list"] as const;
const ACTIONS = ["read", "edit", "exec", "computer", "other"] as const;
const CAUSES = ["transient", "permanent", "unknown_outcome", "permission", "auth", "unclassified"] as const;
const CODES = ["provider_error", "tool_error", "thrown", "cancelled", "budget_exhausted"] as const;
const SOURCES = ["workspace_context_lookup", "workspace_memory_search"] as const;
const RESULTS = ["resolved", "ambiguous", "missing", "unavailable"] as const;
const row = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const member = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === "string" && values.includes(value as T);

function hasLocalPath(value: string): boolean {
  // Normalize for detection only. Unicode word boundaries keep plain text like 测试/正式环境.
  const normalized = value.normalize("NFKC")
    .replace(/(\d+%)\/(?=\d+%(?![\p{L}\p{N}_./\\%]))/gu, "$1 ");
  const encodedSeparator = /%(?:25)*(?:2f|5c)/i;
  const rootedPath = /(?:^|[^\p{L}\p{N}_./\\:-])(?:[a-z]:[\\/]+|~[\w.-]*[\\/]|[\\/]+)(?=[^\s/\\])|:(?:\/(?!\/)|\\)(?=\S)/iu;
  const localReference = /\b(?:file|smb|vscode(?:-remote)?):[\\/]|\$(?:HOME\b|\{HOME\})|(?:^|[^\p{L}\p{N}_.])\.\.[\\/]/iu;
  const attachedPosixPath = /\p{Script=Han}\/(?:Users|Volumes|private|tmp|home|etc|var|opt|mnt|srv|root)\//iu;
  return encodedSeparator.test(normalized) || rootedPath.test(normalized)
    || localReference.test(normalized) || attachedPosixPath.test(normalized);
}

function explanation(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > 1200) return undefined;
  // An emoji presentation selector is allowed only after an emoji base. Check the rest as before.
  const inspected = value.replace(/(\p{Emoji})\uFE0F/gu, "$1");
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}|(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-)\S{8,}|(?:token|api.?key|password|secret)\s*[:=]|bearer\s+\S{8,}|https?:\/\/\S*\?/iu.test(inspected)
    || hasLocalPath(inspected)) return undefined;
  return value.trim();
}

export function workspaceQuestionDetails(raw: unknown) {
  const value = row(raw);
  const rawFailures = Array.isArray(value?.failures) ? value.failures : [];
  const outcomeUnknown = rawFailures.some(rawFailure => {
    const failure = row(rawFailure);
    return failure?.outcome === "unknown" || failure?.cause === "unknown_outcome";
  });
  const failures = rawFailures.slice(0, 2).flatMap(rawFailure => {
    const item = row(rawFailure);
    const action = item?.action;
    const cause = item?.cause;
    const outcome = item?.outcome;
    if (!item || !member(ACTIONS, action) || !member(CAUSES, cause) || (outcome !== "failed" && outcome !== "unknown")) return [];
    const attempts = typeof item.attempts === "number" && Number.isSafeInteger(item.attempts) && item.attempts > 0 ? item.attempts : null;
    return [{ action, cause, lastAt: interactionInstant(item.lastAt), outcome: outcome as "failed" | "unknown", attempts,
      tool: member(AUDITED_TOOLS, item.tool) ? item.tool : undefined, target: isSafeRuntimeTargetLabel(item.target) ? item.target : undefined,
      technicalCode: member(CODES, item.technicalCode) ? item.technicalCode : undefined,
      retryable: action === "read" && cause === "transient" && outcome === "failed" && item.retryable === true }];
  });
  const rawChoices = value?.choices;
  const choices: { action: ToolRecoveryAction; recommended: boolean }[] = [];
  if (failures.length && rawFailures.length === failures.length && Array.isArray(rawChoices) && rawChoices.length <= TOOL_RECOVERY_ACTIONS.length) {
    const retryable = failures.every(failure => failure.retryable && failure.attempts !== null && failure.attempts < 3);
    for (const candidate of rawChoices) {
      const choice = row(candidate);
      const action = choice?.action;
      if (!member(TOOL_RECOVERY_ACTIONS, action) || choices.some(existing => existing.action === action)
        || outcomeUnknown && !["check_outcome", "skip_step", "stop"].includes(action)
        || !outcomeUnknown && action === "check_outcome"
        || action === "retry" && (!retryable || failures.length !== 1)
        || action === "retry_all" && (!retryable || failures.length < 2)) continue;
      choices.push({ action, recommended: choice?.recommended === true });
    }
  }
  const checked = (Array.isArray(value?.checked) ? value.checked.slice(0, 4) : []).flatMap(rawCheck => {
    const check = row(rawCheck);
    return check?.query === null && member(SOURCES, check.source) && member(RESULTS, check.result)
      ? [{ source: check.source, result: check.result }] : [];
  });
  // A heading may only repeat a target from the admitted audit rows.
  const auditLabel = failures.length === 1 ? failures[0].target ?? failures[0].tool : undefined;
  const headingTarget = auditLabel === value?.headingTarget ? auditLabel : undefined;
  return { failures, choices, checked, headingTarget, outcomeUnknown, why: explanation(value?.why), missing: explanation(value?.missing),
    canContinueWithAssumption: value?.canContinueWithAssumption === true && (value.reason === "explicit" || value.reason === "lookup_ambiguous") };
}

/** Keep legacy answer values unchanged; only Host-verified roster rows add explanation or priority. */
export function questionOptionRows(options: string[], raw: unknown) {
  const details = Array.isArray(raw) ? raw.slice(0, 32).map(row) : [];
  const rows = options.map(label => {
    const matches = details.filter(detail => detail?.label === label);
    const detail = matches.length === 1 && options.indexOf(label) === options.lastIndexOf(label) ? matches[0] : undefined;
    return { label, note: detail?.source === "workspace_roster" ? explanation(detail.note) : undefined,
      recommended: detail?.source === "workspace_roster" && detail.recommended === true };
  });
  const recommended = rows.filter(option => option.recommended);
  if (recommended.length === 1) return [...recommended, ...rows.filter(option => !option.recommended)];
  return rows.map(option => ({ ...option, recommended: false }));
}
