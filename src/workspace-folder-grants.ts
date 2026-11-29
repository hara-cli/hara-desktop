import { WorkspaceViewError } from "./workspace-dev-errors.ts";

export const FOLDER_GRANTS_CAPABILITY = "workspace.folder-grants.read.v1";
export interface FolderGrantScope {
  viewEpoch: number;
  workspaceId: string;
  resourceGeneration: string;
  agentId: string;
  agentEpoch: number;
}
export interface FolderGrant {
  id: string;
  path: string;
  createdAt: string;
  source: "manual" | "request";
  access: "read";
  status: "ready" | "unavailable";
  lifetime?: "kept" | "task";
}
export interface FolderGrantView { revision: number; grants: FolderGrant[] }
export type FolderGrantChange = { kind: "register"; path: string; revision: number }
  | { kind: "remove"; grantId: string; revision: number };

export function folderGrantView(raw: unknown): FolderGrantView {
  const invalid = () => new WorkspaceViewError("ws.notice.invalidView");
  if (!raw || typeof raw !== "object") throw invalid();
  const value = raw as Partial<FolderGrantView>;
  if (!Number.isSafeInteger(value.revision) || !value.revision || value.revision < 1
    || !Array.isArray(value.grants) || value.grants.length > 48) throw invalid();
  const ids = new Set<string>();
  for (const row of value.grants) {
    if (!row || typeof row.id !== "string" || !UUID.test(row.id) || ids.has(row.id)
      || !validFolderPath(row.path)
      || typeof row.createdAt !== "string" || !Number.isFinite(Date.parse(row.createdAt))
      || !["manual", "request"].includes(row.source) || row.access !== "read"
      || !["ready", "unavailable"].includes(row.status)
      || (row.lifetime !== undefined && !["kept", "task"].includes(row.lifetime))) throw invalid();
    ids.add(row.id);
  }
  return { revision: value.revision, grants: value.grants.map(({ id, path, createdAt, source, access, status, lifetime }) =>
    ({ id, path, createdAt, source, access, status, ...(lifetime ? { lifetime } : {}) })) };
}

export const FOLDER_ACCESS_CAPABILITY = "workspace.folder-access.read.v1";
export const FOLDER_DECISIONS = ["allow_task", "allow_kept", "change_folder", "decline"] as const;
export type FolderDecision = typeof FOLDER_DECISIONS[number];
export type FolderDecisionResult = "granted" | "declined" | "closed" | "unavailable" | "review";
export type FolderRequestSource = { kind: "user_message"; messageId: string } | { kind: "folder_picker" | "unverified_context" };
export interface FolderAccessRequest {
  id: string;
  path: string;
  source: FolderRequestSource;
  requestedAt: string;
}
export interface FolderAccessScope {
  viewEpoch: number;
  workspaceId: string;
  resourceGeneration: string;
  agentId: string;
  sessionId: string;
  runId: string;
  request: FolderAccessRequest;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
export function validFolderPath(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && value.length <= 4096
    && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
    && value.slice(1).split("/").every(part => part && part !== "." && part !== "..");
}

export function parseFolderAccessRequest(raw: unknown): FolderAccessRequest | null {
  const row = record(raw), source = record(row?.source), choices = row?.choices;
  if (!row || row.kind !== "folder_access" || row.scope !== "read" || typeof row.id !== "string" || !UUID.test(row.id)
    || !validFolderPath(row.path) || typeof row.requestedAt !== "string" || row.requestedAt.length > 40
    || !Number.isFinite(Date.parse(row.requestedAt)) || !source || !Array.isArray(choices)
    || choices.length !== FOLDER_DECISIONS.length || !FOLDER_DECISIONS.every(decision => choices.includes(decision))) return null;
  if (source.kind === "user_message" && typeof source.messageId === "string" && UUID.test(source.messageId)) {
    return { id: row.id, path: row.path, requestedAt: row.requestedAt, source: { kind: source.kind, messageId: source.messageId } };
  }
  if (source.kind !== "folder_picker" && source.kind !== "unverified_context") return null;
  return { id: row.id, path: row.path, requestedAt: row.requestedAt, source: { kind: source.kind } };
}

export function folderDecisionResult(raw: unknown): FolderDecisionResult {
  const state = record(raw)?.state;
  if (state === "granted" || state === "declined" || state === "closed" || state === "unavailable" || state === "review") return state;
  throw new WorkspaceViewError("ws.notice.invalidView");
}
