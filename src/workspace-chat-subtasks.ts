// Closed parser and presentation helpers for Host-governed colleague delegations (Slice 1).
// No network, DOM, or opener side effects.

export const LIVE_SUBTASKS_CAPABILITY = "workspace.live-trace.subtasks.v1";
export const CHAT_WORK_SUBTASKS_CAPABILITY = "workspace.chat-work.subtasks.v1";
export const SUBTASK_HIDDEN = "\u2063HIDDEN\u2063";

export const MAX_SUBTASKS = 16;
export const MAX_SUBTASK_STEPS = 10_000;
export const MAX_SUBTASK_NAME_CHARS = 40;
export const MAX_SUBTASK_LABEL_CHARS = 60;
export const MAX_MORE_SUBTASKS = 10_000;
const MAX_OFFSET_MS = Number.MAX_SAFE_INTEGER;

export type WorkSubtaskStatus = "running" | "completed" | "error" | "cancelled";
export type WorkSubtaskResultCode =
  | "verified"
  | "retained_receipt"
  | "needs_input"
  | "usage_exhausted"
  | "cancelled"
  | "failed";

export const SUBTASK_CORE_TOOL_NAMES = Object.freeze([
  "workspace_read",
  "workspace_write",
  "workspace_verify",
  "workspace_search",
  "workspace_project_memory",
  "workspace_folder_request",
  "workspace_memory_search",
  "workspace_memory_write",
  "workspace_memory_promote",
  "workspace_instruction_update",
  "workspace_native_evidence",
  "ask_user",
  "read_file",
  "write_file",
  "edit_file",
  "ls",
  "grep",
  "bash",
  "shell",
  "other",
] as const);
export type SubtaskCoreToolName = typeof SUBTASK_CORE_TOOL_NAMES[number];
const CORE_TOOL_SET: ReadonlySet<string> = new Set(SUBTASK_CORE_TOOL_NAMES);

export interface WorkSubtaskItem {
  id: string;
  startSeq: number;
  agentId: string;
  name: string;
  taskLabel: string;
  status: WorkSubtaskStatus;
  startedOffsetMs: number;
  durationMs: number | null;
  steps: number;
  lastToolName?: SubtaskCoreToolName;
  resultCode?: WorkSubtaskResultCode;
  cancellable?: boolean;
}

export interface SubtaskProjection {
  subtasks: WorkSubtaskItem[];
  moreSubtasks?: number;
}

type SubtaskStageReport = {
  events: readonly { seq: number; kind: string; phase: string; toolName: string | null }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const AGENT_ID = /^ag_[a-zA-Z0-9_-]{1,128}$/u;
const DISALLOWED_CHARS = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
// Aligned with Core chat-work-subtasks.ts TOKEN_PREFIX + chat-work-commands.ts CREDENTIAL_ARGUMENT_PATTERN
// so natural prose like "Fix password: reset flow" is never silently dropped.
const TOKEN_PREFIX = /(?:\b(?:sk[-_][A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|xox[baprs]-[A-Za-z0-9-]{8,}|AIza[0-9A-Za-z_-]{16,}|A(?:KIA|SIA)[0-9A-Z]{16})\b|\bBearer\s+[A-Za-z0-9._~+/=-]{6,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/iu;
const CREDENTIAL_ARGUMENT = /(?:^|[\s"'])(?:--(?:password|passwd|token|api-key|secret)(?:=|\s+)\S|-[pP][^\s"']+|Authorization\s*[:=]|(?:[A-Z][A-Z0-9_]*_)?(?:PASSWORD|PASSWD|TOKEN|SECRET|API_KEY)=)|https?:\/\/[^\s/:@]+:[^\s/@]+@/iu;

const REQUIRED_KEYS = [
  "id", "startSeq", "agentId", "name", "taskLabel", "status", "startedOffsetMs", "durationMs", "steps",
] as const;
const OPTIONAL_KEYS = ["lastToolName", "resultCode", "cancellable"] as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const hasExactFields = (v: Record<string, unknown>): boolean =>
  REQUIRED_KEYS.every(k => Object.hasOwn(v, k))
  && Object.keys(v).every(k => (REQUIRED_KEYS as readonly string[]).includes(k) || (OPTIONAL_KEYS as readonly string[]).includes(k));
const boundedInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;

function validDisplayText(value: unknown, maxChars: number): value is string {
  if (typeof value !== "string" || !value) return false;
  if (value === SUBTASK_HIDDEN) return true;
  if (DISALLOWED_CHARS.test(value)) return false;
  if (!value.trim() || [...value].length > maxChars) return false;
  const nfkc = value.normalize("NFKC");
  if (TOKEN_PREFIX.test(value) || TOKEN_PREFIX.test(nfkc) || CREDENTIAL_ARGUMENT.test(value) || CREDENTIAL_ARGUMENT.test(nfkc)) return false;
  return true;
}

function validStatusResultPair(status: WorkSubtaskStatus, resultCode: unknown): boolean {
  if (status === "running") return resultCode === undefined;
  if (status === "completed") return resultCode === "verified" || resultCode === "retained_receipt" || resultCode === "needs_input";
  if (status === "error") return resultCode === "failed" || resultCode === "usage_exhausted";
  if (status === "cancelled") return resultCode === "cancelled";
  return false;
}

export function parseWorkSubtaskItem(value: unknown, mode: "live" | "persisted"): WorkSubtaskItem | null {
  if (!isRecord(value) || !hasExactFields(value)) return null;
  if (typeof value.id !== "string" || !UUID.test(value.id)) return null;
  if (!boundedInt(value.startSeq, 1, 1_000_000)) return null;
  if (typeof value.agentId !== "string" || !AGENT_ID.test(value.agentId)) return null;
  if (!validDisplayText(value.name, MAX_SUBTASK_NAME_CHARS)) return null;
  if (!validDisplayText(value.taskLabel, MAX_SUBTASK_LABEL_CHARS)) return null;
  if (value.status !== "running" && value.status !== "completed" && value.status !== "error" && value.status !== "cancelled") return null;
  const status: WorkSubtaskStatus = value.status;
  if (mode === "persisted" && status === "running") return null;
  if (!boundedInt(value.startedOffsetMs, 0, MAX_OFFSET_MS)) return null;
  if (status === "running") {
    if (value.durationMs !== null) return null;
  } else if (!boundedInt(value.durationMs, 0, MAX_OFFSET_MS)) {
    return null;
  }
  if (!boundedInt(value.steps, 0, MAX_SUBTASK_STEPS)) return null;
  if (!validStatusResultPair(status, value.resultCode)) return null;

  let lastToolName: SubtaskCoreToolName | undefined;
  if (Object.hasOwn(value, "lastToolName")) {
    if (mode === "persisted" || status !== "running" || typeof value.lastToolName !== "string" || !CORE_TOOL_SET.has(value.lastToolName)) return null;
    lastToolName = value.lastToolName as SubtaskCoreToolName;
  }
  let cancellable: boolean | undefined;
  if (Object.hasOwn(value, "cancellable")) {
    if (mode === "persisted" || status !== "running" || typeof value.cancellable !== "boolean") return null;
    cancellable = value.cancellable;
  }

  return {
    id: value.id,
    startSeq: value.startSeq,
    agentId: value.agentId,
    name: value.name,
    taskLabel: value.taskLabel,
    status,
    startedOffsetMs: value.startedOffsetMs,
    durationMs: value.durationMs,
    steps: value.steps,
    ...(lastToolName !== undefined ? { lastToolName } : {}),
    ...(value.resultCode !== undefined ? { resultCode: value.resultCode as WorkSubtaskResultCode } : {}),
    ...(cancellable !== undefined ? { cancellable } : {}),
  };
}

/**
 * Closed parser for subtask projection (`subtasks` + optional `moreSubtasks`).
 * Returns `null` if malformed (caller drops the entire subtask projection without breaking the parent card/trace).
 */
export function parseSubtaskProjection(
  rawSubtasks: unknown,
  rawMoreSubtasks: unknown,
  mode: "live" | "persisted",
  report?: SubtaskStageReport,
): SubtaskProjection | null {
  if (rawSubtasks === undefined) return null;
  if (!Array.isArray(rawSubtasks) || rawSubtasks.length === 0 || rawSubtasks.length > MAX_SUBTASKS) return null;
  let moreSubtasks: number | undefined;
  if (rawMoreSubtasks !== undefined) {
    if (!boundedInt(rawMoreSubtasks, 1, MAX_MORE_SUBTASKS)) return null;
    moreSubtasks = rawMoreSubtasks;
  }
  const items: WorkSubtaskItem[] = [];
  const seenIds = new Set<string>();
  let prevSeq = 0;
  for (const row of rawSubtasks) {
    const parsed = parseWorkSubtaskItem(row, mode);
    if (!parsed || seenIds.has(parsed.id) || parsed.startSeq <= prevSeq) return null;
    if (mode === "persisted" && report) {
      const matches = report.events.filter(
        event => event.kind === "tool_call" && event.phase === "start" && event.toolName === "agent_contact" && event.seq === parsed.startSeq,
      );
      if (matches.length !== 1) return null;
    }
    seenIds.add(parsed.id);
    prevSeq = parsed.startSeq;
    items.push(parsed);
  }
  return { subtasks: items, ...(moreSubtasks !== undefined ? { moreSubtasks } : {}) };
}

export interface SubtaskColleagueStatus {
  agentId: string;
  runId: string | null;
  taskState: string | null;
  completionState: string | null;
  hasPendingQuestion: boolean;
}

/**
 * True when a fresh colleague snapshot confirms the colleague is no longer paused/awaiting_user
 * on this subtask's runId (e.g., the user already answered in the colleague's chat).
 */
export function isSubtaskWaitingResolved(
  item: WorkSubtaskItem,
  colleagueStatuses?: ReadonlyMap<string, SubtaskColleagueStatus>,
): boolean {
  if (item.resultCode !== "needs_input" || !colleagueStatuses) return false;
  const status = colleagueStatuses.get(item.agentId);
  if (!status) return false;
  const stillWaitingHere = status.runId === item.id
    && status.taskState === "paused"
    && (status.completionState === "awaiting_user" || status.hasPendingQuestion);
  return !stillWaitingHere;
}

/** Q3 summary counts: total includes `moreSubtasks`, status breakdowns count only the listed <=16 items.
 * B1: historical (earlier-turn) cards or colleagues whose live status moved past awaiting_user
 * never count `needs_input` as currently waiting or auto-expand for it. */
export function summarizeSubtasks(
  subtasks: readonly WorkSubtaskItem[],
  moreSubtasks?: number,
  historical = false,
  colleagueStatuses?: ReadonlyMap<string, SubtaskColleagueStatus>,
) {
  const total = subtasks.length + (moreSubtasks ?? 0);
  let waiting = 0;
  let unfinished = 0;
  for (const item of subtasks) {
    if (!historical && item.resultCode === "needs_input" && !isSubtaskWaitingResolved(item, colleagueStatuses)) waiting++;
    if (item.status === "error" || item.status === "cancelled") unfinished++;
  }
  return { total, waiting, unfinished, defaultExpanded: waiting > 0 || unfinished > 0 };
}

/** Q2 monotonic base elapsed from the same Host live-trace frame. */
export function subtaskElapsedBaseMs(traceElapsedMs: number, startedOffsetMs: number): number {
  return Math.max(0, traceElapsedMs - startedOffsetMs);
}

/** Format milliseconds as `m:ss` (e.g. `0:05`, `1:23`). */
export function formatSubtaskElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
}

export type SubtaskToolKey =
  | "ws.subtasks.tool.read"
  | "ws.subtasks.tool.write"
  | "ws.subtasks.tool.search"
  | "ws.subtasks.tool.verify"
  | "ws.subtasks.tool.command"
  | "ws.subtasks.tool.ask"
  | "ws.subtasks.tool.memory"
  | "ws.subtasks.tool.generic";

export function subtaskToolCopyKey(toolName?: string): SubtaskToolKey {
  switch (toolName) {
    case "workspace_read":
    case "read_file":
    case "ls":
      return "ws.subtasks.tool.read";
    case "workspace_write":
    case "write_file":
    case "edit_file":
      return "ws.subtasks.tool.write";
    case "workspace_search":
    case "grep":
      return "ws.subtasks.tool.search";
    case "workspace_verify":
    case "workspace_native_evidence":
      return "ws.subtasks.tool.verify";
    case "bash":
    case "shell":
      return "ws.subtasks.tool.command";
    case "ask_user":
      return "ws.subtasks.tool.ask";
    case "workspace_project_memory":
    case "workspace_memory_search":
    case "workspace_memory_write":
    case "workspace_memory_promote":
    case "workspace_instruction_update":
      return "ws.subtasks.tool.memory";
    default:
      return "ws.subtasks.tool.generic";
  }
}
