import { parseWebSearches, parseWebMarkers, type WebSearchStep, type WebCitationMarker } from "./workspace-web-search.ts";
import { parseSubtaskProjection, type WorkSubtaskItem } from "./workspace-chat-subtasks.ts";
import type { RuntimeStageReport } from "./runtime-stage-events.ts";
import { opaqueFileLinkId } from "./workspace-file-links.ts";

export const CHAT_WORK_CAPABILITY = "workspace.chat-work.v1";
export const CHAT_WORK_COMMANDS_CAPABILITY = "workspace.chat-work.commands.v1";
export const CHAT_WORK_HIDDEN = "\u2063HIDDEN\u2063";
export interface WorkToolDetail { endSeq: number; ref?: { root: string; rel: string }; query?: string }
export interface WorkHunk { oldStart: number; newStart: number; lines: [" " | "+" | "-", string][] }
export interface WorkFileChange {
  root: string; rel: string; kind: "add" | "modify" | "delete" | "rename";
  adds: number | null; dels: number | null; from?: string; hunks?: WorkHunk[];
  omitted?: "large" | "binary" | "secret" | "outside";
}
export interface WorkChangeSet { files: WorkFileChange[]; moreFiles: number | null; outside?: true; copyable: boolean }
export interface WorkCommandRun {
  startSeq: number; endSeq: number; cmd: string; dir: string; exit: number; copyable: boolean;
}
export interface ConversationWork {
  version: 1; attemptId: string; tools: WorkToolDetail[]; changeSet?: WorkChangeSet; commands?: WorkCommandRun[]; webSearches?: WebSearchStep[]; webCitationMarkers?: WebCitationMarker[];
  subtasks?: WorkSubtaskItem[]; moreSubtasks?: number;
}

const MAX_CARD_BYTES = 512 * 1024;
const MAX_CHANGE_BYTES = 256 * 1024;
const MAX_FILE_LINES = 400;
const utf8 = new TextEncoder();
const control = /[\p{Cc}\p{Cf}\p{Cs}]/u;
const component = /^[\p{L}\p{N}_-][\p{L}\p{N}\p{M}_. -]*$/u;
const privateComponent = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|auth\.json|credentials?(?:[._-].*)?|secrets?(?:[._-].*)?|.*\.(?:pem|key|p12|pfx))$/iu;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
const member = <T extends string>(value: unknown, values: readonly T[]): value is T => typeof value === "string" && values.includes(value as T);
function fields(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  return required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}
function relativePath(value: unknown): value is string {
  if (typeof value !== "string" || !value.length || value.length > 512 || utf8.encode(value).length > 512) return false;
  const parts = value.split("/");
  return parts.length <= 32 && parts.every(part => component.test(part) && !/[. ]$/u.test(part) && !privateComponent.test(part));
}
function validQuery(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 160 && (value === CHAT_WORK_HIDDEN
    || !control.test(value) && [...value].length <= 80 && !/[\\/\u2044\u2215\u29f8]|%[\da-f]{2}|(^|\s)~|\b[a-z]:[\s\w]/iu.test(value.normalize("NFKC")));
}
function workHunk(value: unknown): WorkHunk | undefined {
  if (!record(value) || !fields(value, ["oldStart", "newStart", "lines"])
    || !integer(value.oldStart, Number.MAX_SAFE_INTEGER - MAX_FILE_LINES) || !integer(value.newStart, Number.MAX_SAFE_INTEGER - MAX_FILE_LINES)
    || !Array.isArray(value.lines) || !value.lines.length || value.lines.length > MAX_FILE_LINES) return;
  const lines: WorkHunk["lines"] = [];
  for (const row of value.lines) {
    if (!Array.isArray(row) || row.length !== 2 || !member(row[0], [" ", "+", "-"])
      || typeof row[1] !== "string" || row[1].length > MAX_CHANGE_BYTES || control.test(row[1].replace(/\t/g, ""))) return;
    lines.push([row[0], row[1]]);
  }
  if ((value.oldStart === 0 && lines.some(([mark]) => mark !== "+")) || (value.newStart === 0 && lines.some(([mark]) => mark !== "-"))) return;
  return { oldStart: value.oldStart, newStart: value.newStart, lines };
}
function workFile(value: unknown, budget: { bytes: number }): WorkFileChange | undefined {
  if (!record(value) || !fields(value, ["root", "rel", "kind", "adds", "dels"], ["from", "hunks", "omitted"])
    || typeof value.root !== "string" || !/^[a-f0-9]{64}$/u.test(value.root) || !relativePath(value.rel)
    || !member(value.kind, ["add", "modify", "delete", "rename"]) || (value.kind === "rename" ? !relativePath(value.from) : Object.hasOwn(value, "from"))
    || (value.adds !== null && !integer(value.adds)) || (value.dels !== null && !integer(value.dels))
    || (Object.hasOwn(value, "omitted") && !member(value.omitted, ["large", "binary", "secret", "outside"]))) return;
  const file: WorkFileChange = { root: value.root, rel: value.rel, kind: value.kind, adds: value.adds, dels: value.dels };
  if (value.kind === "rename" && typeof value.from === "string") file.from = value.from;
  if (member(value.omitted, ["large", "binary", "secret", "outside"])) file.omitted = value.omitted;
  if (!Object.hasOwn(value, "hunks")) return file;
  if (file.omitted || file.kind === "delete" || !Array.isArray(value.hunks) || !value.hunks.length || value.hunks.length > MAX_FILE_LINES) return;
  const hunks: WorkHunk[] = [];
  let count = 0, adds = 0, dels = 0, nextOld = 0, nextNew = 0;
  for (const entry of value.hunks) {
    const hunk = workHunk(entry);
    if (!hunk || hunk.oldStart < nextOld || hunk.newStart < nextNew) return;
    count += hunk.lines.length;
    if (count > MAX_FILE_LINES) return;
    nextOld = hunk.oldStart;
    nextNew = hunk.newStart;
    for (const [mark, text] of hunk.lines) {
      budget.bytes += utf8.encode(text).length;
      if (budget.bytes > MAX_CHANGE_BYTES) return;
      if (mark !== "+") nextOld++;
      if (mark !== "-") nextNew++;
      if (mark === "+") adds++;
      if (mark === "-") dels++;
    }
    hunks.push(hunk);
  }
  return adds === file.adds && dels === file.dels ? { ...file, hunks } : undefined;
}
function workChangeSet(value: unknown): WorkChangeSet | undefined {
  if (!record(value) || !fields(value, ["files", "moreFiles", "copyable"], ["outside"])
    || !Array.isArray(value.files) || value.files.length > 50 || (value.moreFiles !== null && !integer(value.moreFiles))
    || (Object.hasOwn(value, "outside") && value.outside !== true) || typeof value.copyable !== "boolean") return;
  const files: WorkFileChange[] = [], seen = new Set<string>(), budget = { bytes: 0 };
  for (const entry of value.files) {
    const file = workFile(entry, budget);
    if (!file) return;
    const identity = JSON.stringify([file.root, file.rel]);
    if (seen.has(identity) || (value.copyable && !file.hunks)) return;
    seen.add(identity); files.push(file);
  }
  if (value.copyable && (!files.length || value.moreFiles !== 0 || value.outside)) return;
  const result: WorkChangeSet = { files, moreFiles: value.moreFiles, copyable: value.copyable, ...(value.outside === true ? { outside: true } : {}) };
  return utf8.encode(JSON.stringify(result)).length <= MAX_CHANGE_BYTES ? result : undefined;
}
// Match each admitted command to one native bash start/end pair in this Codex attempt.
function workCommands(value: unknown, report: RuntimeStageReport): WorkCommandRun[] | undefined {
  if (report.runtime?.id !== "codex" || !Array.isArray(value) || value.length < 1 || value.length > 3) return;
  const nativeBash = report.events.filter(event => event.kind === "tool_call" && event.source === "native_event" && event.toolName === "bash");
  const commands: WorkCommandRun[] = [];
  let previousStart = 0;
  for (const row of value) {
    if (!record(row) || !fields(row, ["startSeq", "cmd", "dir", "end", "exit", "show", "copyable"])
      || !integer(row.startSeq, 1_000_000) || row.startSeq <= previousStart || row.end !== "exit"
      || !integer(row.exit, 0x7fff_ffff) || row.show !== true || typeof row.copyable !== "boolean"
      || (row.dir !== "." && !relativePath(row.dir)) || typeof row.cmd !== "string" || !row.cmd.trim()
      || row.cmd.length > 400 || [...row.cmd].length > 200
      || (row.cmd === CHAT_WORK_HIDDEN ? row.copyable : control.test(row.cmd))) return;
    const pair = nativeBash.filter(event => event.call === row.startSeq);
    const [start, end] = pair;
    if (pair.length !== 2 || start.phase !== "start" || start.seq !== row.startSeq || start.outcome !== null
      || end.phase !== "end" || end.seq <= start.seq || end.outcome !== (row.exit === 0 ? "completed" : "error")) return;
    commands.push({ startSeq: row.startSeq, endSeq: end.seq, cmd: row.cmd, dir: row.dir, exit: row.exit, copyable: row.copyable });
    previousStart = row.startSeq;
  }
  return commands;
}

/** Only matching evidence in the settled reply's report can identify tool and command details. */
export function parseConversationWork(value: unknown, report: RuntimeStageReport, fileLinks: boolean, commandRuns = false, webSearch = false, replyText = "", subtasksEnabled = false): ConversationWork | null {
  if (report.state !== "completed" || !record(value) || !fields(value, ["version", "attemptId", "tools"], ["changeSet", ...(commandRuns ? ["commands"] : []), ...(webSearch ? ["webSearches", "webCitationMarkers"] : []), "subtasks", "moreSubtasks"])
    || value.version !== 1 || !opaqueFileLinkId(value.attemptId) || value.attemptId !== report.attemptId
    || !Array.isArray(value.tools) || value.tools.length > 256) return null;
  const events = new Map(report.events.filter(row => row.kind === "tool_call" && row.phase === "end"
    && row.outcome === "completed" && row.source === "host").map(row => [row.seq, row]));
  const tools: WorkToolDetail[] = [];
  let previous = 0;
  for (const tool of value.tools) {
    if (!record(tool) || !fields(tool, ["endSeq"], ["ref", "query"]) || !integer(tool.endSeq, 1_000_000) || tool.endSeq <= previous) return null;
    const event = events.get(tool.endSeq);
    if (!event || (!Object.hasOwn(tool, "ref") && !Object.hasOwn(tool, "query"))) return null;
    const next: WorkToolDetail = { endSeq: tool.endSeq };
    if (Object.hasOwn(tool, "ref")) {
      const ref = tool.ref;
      if (!fileLinks || event.toolName !== "workspace_read" || !record(ref) || !fields(ref, ["root", "rel"])
        || !opaqueFileLinkId(ref.root) || !relativePath(ref.rel)) return null;
      next.ref = { root: ref.root, rel: ref.rel };
    }
    if (Object.hasOwn(tool, "query")) {
      if (!validQuery(tool.query)) return null;
      next.query = tool.query;
    }
    tools.push(next);
    previous = tool.endSeq;
  }
  const changeSet = workChangeSet(value.changeSet);
  if (Object.hasOwn(value, "changeSet") && !changeSet) return null;
  const commands = commandRuns ? workCommands(value.commands, report) : undefined;
  if (Object.hasOwn(value, "commands") && !commands) return null;
  const searches = webSearch && Object.hasOwn(value, "webSearches") ? parseWebSearches(value.webSearches, report) : undefined;
  // A malformed web extension must not erase independently verified tools, changes or commands.
  // Drop the entire unverified web projection (including its citations), never select a subset.
  // A malformed citation alone is never linked. Retain independently verified source rows.
  const markers = searches && Object.hasOwn(value, "webCitationMarkers")
    ? parseWebMarkers(value.webCitationMarkers, searches, report, replyText) : undefined;
  // Unnegotiated or malformed subtask extensions are stripped/dropped independently without
  // erasing verified tools, changes, commands, or web sources.
  const subtaskProjection = subtasksEnabled && Object.hasOwn(value, "subtasks")
    ? parseSubtaskProjection(value.subtasks, Object.hasOwn(value, "moreSubtasks") ? value.moreSubtasks : undefined, "persisted", report)
    : null;
  const result: ConversationWork = { version: 1, attemptId: value.attemptId, tools,
    ...(searches ? { webSearches: searches } : {}), ...(markers ? { webCitationMarkers: markers } : {}),
    ...(changeSet ? { changeSet } : {}), ...(commands ? { commands } : {}),
    ...(subtaskProjection ? { subtasks: subtaskProjection.subtasks, ...(subtaskProjection.moreSubtasks !== undefined ? { moreSubtasks: subtaskProjection.moreSubtasks } : {}) } : {}) };
  if (utf8.encode(JSON.stringify(result)).length <= MAX_CARD_BYTES) return result;
  if (searches || markers) {
    const withoutWeb: ConversationWork = { version: 1, attemptId: value.attemptId, tools,
      ...(changeSet ? { changeSet } : {}), ...(commands ? { commands } : {}),
      ...(subtaskProjection ? { subtasks: subtaskProjection.subtasks, ...(subtaskProjection.moreSubtasks !== undefined ? { moreSubtasks: subtaskProjection.moreSubtasks } : {}) } : {}) };
    if (utf8.encode(JSON.stringify(withoutWeb)).length <= MAX_CARD_BYTES) return withoutWeb;
  }
  return null;
}

export function chatWorkReferenceId(value: unknown): string | null {
  return record(value) && fields(value, ["referenceId"]) && opaqueFileLinkId(value.referenceId) ? value.referenceId : null;
}

/** The Host attests exact LF content. Copy only the complete add/modify forms we can reconstruct. */
export function chatWorkUnifiedDiff(changes: WorkChangeSet): string | null {
  if (!changes.copyable || !changes.files.length || changes.files.some(file => file.kind !== "add" && file.kind !== "modify")) return null;
  const patch: string[] = [];
  for (const file of changes.files) {
    const oldPath = file.kind === "add" ? "/dev/null" : `a/${file.rel}`;
    patch.push(`--- ${oldPath}\t`, `+++ b/${file.rel}\t`);
    for (const hunk of file.hunks ?? []) {
      const oldCount = hunk.lines.filter(([mark]) => mark !== "+").length;
      const newCount = hunk.lines.filter(([mark]) => mark !== "-").length;
      patch.push(`@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@`, ...hunk.lines.map(([mark, text]) => mark + text));
    }
  }
  return patch.join("\n") + "\n";
}
