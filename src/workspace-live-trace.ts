import { parseWebSearches, type WebSearchStep } from "./workspace-web-search.ts";
import { parseSubtaskProjection, type WorkSubtaskItem } from "./workspace-chat-subtasks.ts";
import type { WorkCommandRun, WorkToolDetail } from "./workspace-chat-work.ts";
import { isSafeRuntimeTargetLabel, parseRuntimeStageReport, runtimeStageActivities, type RuntimeStageReport } from "./runtime-stage-events.ts";

export const LIVE_TRACE_CAPABILITY = "workspace.live-trace.v1";
export const REASONING_SUMMARY_CAPABILITY = "workspace.live-trace.reasoning-summary.v1";
export const LIVE_TRACE_PLAN_CAPABILITY = "workspace.live-trace.plan.v1";
const PLAN_STATUSES = ["pending", "in_progress", "completed"] as const;
export interface WorkspaceLivePlan {
  entries: Array<{ text: string; status: typeof PLAN_STATUSES[number] }>;
  truncated: boolean;
}
export interface PublicReasoningSummary { text: string; truncated: boolean }
const PHASES = ["queued", "starting", "thinking", "tool", "writing", "waiting", "settled", "working"] as const;
const WAITS = ["question", "folder_access", "permission", "rate_limit"] as const;

interface LiveSpan {
  seq: number;
  kind: "queued" | "spawn" | "cold_start" | "model_roundtrip" | "tool_call";
  toolName: string | null;
  targetLabel?: string;
  lastActivityMs: number;
  quiet: boolean;
}
export interface WorkspaceLiveTrace {
  report: RuntimeStageReport;
  delivery: "live" | "buffered";
  elapsedMs: number;
  phase: typeof PHASES[number];
  waitingFor: typeof WAITS[number] | null;
  active: LiveSpan[];
  reasoningSummary?: PublicReasoningSummary;
  plan?: WorkspaceLivePlan;
  webSearches?: WebSearchStep[];
  subtasks?: WorkSubtaskItem[];
  moreSubtasks?: number;
}
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const boundedInt = (value: unknown, upper: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= upper;
const oneOf = <T extends string>(choices: readonly T[], value: unknown): value is T =>
  typeof value === "string" && choices.includes(value as T);

function publicSummary(value: unknown): PublicReasoningSummary | undefined {
  const row = object(value);
  if (!row || Object.keys(row).length !== 2 || typeof row.text !== "string" || !row.text.trim() || row.text.length > 4000
    || [...row.text].length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(row.text) || typeof row.truncated !== "boolean") return;
  return { text: row.text, truncated: row.truncated };
}
function currentPlan(value: unknown): WorkspaceLivePlan | undefined {
  const plan = object(value);
  if (!plan || Object.keys(plan).length !== 2 || typeof plan.truncated !== "boolean"
    || !Array.isArray(plan.entries) || !plan.entries.length || plan.entries.length > 32) return;
  const entries: WorkspaceLivePlan["entries"] = [];
  let length = 0;
  for (const value of plan.entries) {
    const entry = object(value);
    if (!entry || Object.keys(entry).length !== 2 || typeof entry.text !== "string" || entry.text.length > 4000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}]/u.test(entry.text)
      || !oneOf(PLAN_STATUSES, entry.status)) return;
    length += [...entry.text].length;
    if (length > 2000) return;
    entries.push({ text: entry.text, status: entry.status });
  }
  return { entries, truncated: plan.truncated };
}
export function latestReasoningSentence(text: string): string {
  const line = text.trim().split(/\r?\n/).pop() ?? "";
  const parts = line.match(/[^.!?。！？…]+[.!?。！？…]*|[.!?。！？…]+/gu);
  return parts?.pop()?.trim() ?? "";
}

export function parseWorkspaceLiveTrace(value: unknown, allowSummary = false, allowPlan = false, allowWebSearch = false, allowSubtasks = false, allowReadScope = false): WorkspaceLiveTrace | null {
  const row = object(value);
  const report = parseRuntimeStageReport(row?.report, allowReadScope);
  if (!row || !report || !oneOf(PHASES, row.phase) || (row.waitingFor !== null && !oneOf(WAITS, row.waitingFor))
    || !boundedInt(row.elapsedMs, 86_400_000) || !boundedInt(row.steps, 1_000_000)
    || (row.delivery !== "live" && row.delivery !== "buffered") || !Array.isArray(row.active) || row.active.length > 256) return null;
  const running = report.state === "running";
  if (running === (row.phase === "settled") || (running && (row.phase === "waiting") !== (row.waitingFor !== null))
    || (row.delivery === "buffered" && running && (row.steps !== 0 || report.events.length || row.active.length))
    || (!running && row.active.length)) return null;

  const starts = new Map(report.events.filter(event => event.phase === "start").map(event => [event.seq, event]));
  const active: LiveSpan[] = [];
  const seen = new Set<number>();
  for (const value of row.active) {
    const span = object(value);
    if (!span || !boundedInt(span.seq, 1_000_000) || !boundedInt(span.lastActivityMs, row.elapsedMs)
      || !boundedInt(span.startedMs, span.lastActivityMs) || typeof span.quiet !== "boolean"
      || seen.has(span.seq)) return null;
    seen.add(span.seq);
    const event = starts.get(span.seq);
    // Core may trim an old start from its capped report. Without that record there is no safe display label.
    if (!event) continue;
    if (!oneOf(["queued", "spawn", "cold_start", "model_roundtrip", "tool_call"] as const, span.kind)
      || event.kind !== span.kind || event.offsetMs !== span.startedMs || event.call !== span.call
      || event.toolName !== span.toolName || event.targetLabel !== span.targetLabel) return null;
    active.push({ seq: span.seq, kind: span.kind, toolName: event.toolName, targetLabel: event.targetLabel,
      lastActivityMs: span.lastActivityMs, quiet: span.quiet && row.waitingFor === null });
  }
  const summary = allowSummary && (report.runtime.id === "codex" || report.runtime.id === "pi") ? publicSummary(row.reasoningSummary) : undefined;
  const plan = allowPlan && running && row.delivery === "live" && report.runtime.id === "kimi" ? currentPlan(row.plan) : undefined;
  const searches = allowWebSearch && running && row.delivery === "live" ? parseWebSearches(row.webSearches, report) : null;
  const subtasks = allowSubtasks && running && row.delivery === "live" && Object.hasOwn(row, "subtasks")
    ? parseSubtaskProjection(row.subtasks, Object.hasOwn(row, "moreSubtasks") ? row.moreSubtasks : undefined, "live")
    : null;
  return { report, delivery: row.delivery, elapsedMs: row.elapsedMs, phase: row.phase, waitingFor: row.waitingFor, active,
    ...(summary ? { reasoningSummary: summary } : {}), ...(plan ? { plan } : {}), ...(searches ? { webSearches: searches } : {}),
    ...(subtasks ? { subtasks: subtasks.subtasks, ...(subtasks.moreSubtasks !== undefined ? { moreSubtasks: subtasks.moreSubtasks } : {}) } : {}) };
}

const TOOL_ACTIONS = {
  read: ["read", "read_file", "workspace_read", "workspace_verify"],
  write: ["write", "write_file", "workspace_write"],
  edit: ["edit", "edit_file", "apply_patch"],
  search: ["grep", "glob", "find", "web_search", "workspace_search", "workspace_memory_search", "rg"],
  list: ["ls", "list_files"],
  command: ["bash", "shell", "exec", "powershell", "run_command"],
} as const;
type ToolAction = keyof typeof TOOL_ACTIONS | "generic";
export function traceToolAction(name: string | null): ToolAction {
  for (const [action, names] of Object.entries(TOOL_ACTIONS)) if (names.some(item => item === name)) return action as ToolAction;
  return "generic";
}

export type TraceRow =
  | { kind: "tool"; seq: number; action: ToolAction; target?: string; count: number; outcome: "completed" | "error" | "cancelled"; error: RuntimeStageReport["errorKind"] }
  | { kind: "retry"; seq: number; count: number; error: RuntimeStageReport["errorKind"] };

export function traceRows(report: RuntimeStageReport): { rows: TraceRow[]; steps: number; failures: number } {
  const rows: TraceRow[] = [];
  let steps = 0, failures = 0;
  for (const event of runtimeStageActivities(report)) {
    const last = rows[rows.length - 1];
    if (event.kind === "retry") {
      if (last?.kind === "retry" && last.error === event.errorKind) last.count++;
      else rows.push({ kind: "retry", seq: event.seq, count: 1, error: event.errorKind });
    }
    if (event.kind !== "tool_call") continue;
    steps++;
    if (!event.endRecorded) continue;
    const action = traceToolAction(event.toolName), outcome = event.outcome;
    if (!outcome) continue;
    if (outcome === "error") failures++;
    if (last?.kind === "tool" && last.action === action && last.outcome === outcome && last.error === event.errorKind) {
      last.count++;
      last.target = event.targetLabel;
    } else rows.push({ kind: "tool", seq: event.seq, action, target: event.targetLabel, count: 1, outcome, error: event.errorKind });
  }
  return { rows, steps, failures };
}

export const CHECKED_WORK_ACTIONS = ["read", "search", "list", "command", "generic"] as const;
type CheckedWorkAction = typeof CHECKED_WORK_ACTIONS[number];
interface CheckedWorkRow {
  seq: number;
  action: CheckedWorkAction;
  target?: string;
  detail?: WorkToolDetail;
  web: boolean;
  webQuery?: string;
  webSearch?: WebSearchStep;
  count: number;
  outcome: NonNullable<RuntimeStageReport["events"][number]["outcome"]>;
}

/** Conversation evidence uses only settled tool metadata, with no diagnostic fields. */
export function checkedWork(report: RuntimeStageReport, toolDetails: readonly WorkToolDetail[] = [], commands: readonly WorkCommandRun[] = [], webSearches: readonly WebSearchStep[] = [], previewEndSeqs?:ReadonlySet<number>) {
  const rows: CheckedWorkRow[] = [];
  const counts = { read: 0, search: 0, list: 0, command: 0, generic: 0 };
  let failures = 0;
  if (report.state !== "completed") return { rows, counts, failures };
  const details = new Map(toolDetails.map(row => [row.endSeq, row]));
  const commandEnds = new Set(commands.map(row => row.endSeq));
  const searchByStart = new Map(webSearches.map(row => [row.seq, row]));
  for (const event of report.events) {
    if (event.kind !== "tool_call" || event.phase !== "end" || !event.outcome || commandEnds.has(event.seq)) continue;
    const action = traceToolAction(event.toolName);
    if (action === "write" || action === "edit") continue;
    const target = action !== "generic" && isSafeRuntimeTargetLabel(event.targetLabel) ? event.targetLabel : undefined;
    const web = event.toolName === "web_search";
    const outcome = event.outcome;
    const last = rows[rows.length - 1];
    const detail = details.get(event.seq);
    const starts = web ? report.events.filter(row => row.kind === "tool_call" && row.phase === "start" && row.toolName === "web_search"
      && row.source === event.source && row.call === event.call && row.seq < event.seq) : [];
    const webSearch = starts.length === 1 ? searchByStart.get(starts[0].seq) : undefined;
    const webQuery = webSearch?.query;
    if (!previewEndSeqs?.has(event.seq) && !(last&&previewEndSeqs?.has(last.seq)) && !webQuery && !last?.webQuery && last?.action === action && last.target === target && last.web === web && last.outcome === outcome
      && last.detail?.query === detail?.query && last.detail?.ref?.root === detail?.ref?.root && last.detail?.ref?.rel === detail?.ref?.rel) last.count++;
    else rows.push({ seq: event.seq, action, target, detail, web, ...(webSearch ? { webQuery, webSearch } : {}), count: 1, outcome });
    counts[action]++;
    if (outcome === "error") failures++;
  }
  return { rows, counts, failures };
}

export function matchesLiveTrace(trace: WorkspaceLiveTrace, scope: {
  workspaceId: string; resourceGeneration: string; agentId: string; sessionId: string; runId: string | null;
  history: readonly { role: string }[];
}): boolean {
  const report = trace.report;
  return report.workspaceId === scope.workspaceId && report.resourceGeneration === scope.resourceGeneration
    && report.agentId === scope.agentId && report.sessionId === scope.sessionId && report.runId === scope.runId
    && scope.history[report.historyStart]?.role === "user";
}
