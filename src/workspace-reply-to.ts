// Desk-side closed read model for workspace.reply-to.v1. The Host is authority;
// message IDs are not inferred from text, history offsets or client nonces.
import { ACTIVE_WORK_OBJECT_HISTORY_PREFIX, STEERING_HISTORY_PREFIX, isInternalUserText, userVisibleText } from "./user-visible-text.ts";
import type { WorkspaceDevMessage, WorkspaceDevSnapshot } from "./workspace-dev-state";

export const REPLY_TO_CAPABILITY = "workspace.reply-to.v1";
export const REPLY_SOURCE_BYTES = 8 * 1024;
const encoder = new TextEncoder();
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
export function replyId(value: unknown): value is string { return typeof value === "string" && value.length === 36 && uuidPattern.test(value); }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const fields = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
export type ReplyUnavailableReason = "removed" | "access_revoked" | "unavailable";
export type ReplyReference = { state: "available"; messageId: string; sourceRole: "user" | "assistant"; preview: string; truncated: boolean }
  | { state: "unavailable"; reason: ReplyUnavailableReason };
export type AvailableReply = Extract<ReplyReference,{state:"available"}>;
export type ReplyIndex = {state:"ready";epoch:string} | {state:"unavailable";epoch:null};
export type ReplyScope = { workspaceId:string; expectedGeneration:string; agentId:string; sessionId:string; expectedConversationRevision:number };
export type ReplySelection = { scope: string; epoch: string; reference: AvailableReply };

export function readReplyIndex(value: unknown): ReplyIndex | null {
  if (!object(value) || !fields(value,["state","epoch"])) return null;
  if (value.state==="ready" && replyId(value.epoch)) return {state:"ready",epoch:value.epoch};
  if (value.state==="unavailable" && value.epoch===null) return {state:"unavailable",epoch:null};
  return null;
}
export function readReplyReference(value: unknown): ReplyReference | null {
  if (!object(value)) return null;
  if (value.state === "unavailable" && fields(value, ["state","reason"])
    && (value.reason === "removed" || value.reason === "access_revoked" || value.reason === "unavailable"))
    return {state:"unavailable",reason:value.reason};
  if (value.state !== "available" || !fields(value,["state","messageId","sourceRole","preview","truncated"])
    || !replyId(value.messageId) || (value.sourceRole!=="user" && value.sourceRole!=="assistant")
    || typeof value.preview!=="string" || !value.preview.trim() || value.preview.length>512 || typeof value.truncated!=="boolean"
    || encoder.encode(value.preview).length>512 || Array.from(value.preview).length>240
    || value.preview.split("\n").length>3 || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u.test(value.preview)
    || /[\uD800-\uDFFF]/u.test(value.preview)) return null;
  return {state:"available",messageId:value.messageId,sourceRole:value.sourceRole,preview:value.preview,truncated:value.truncated};
}
export function isReplyBody(text:string): boolean {
  return Boolean(text.trim()) && text.trim()!=="/continue" && !isInternalUserText(text)
    && !text.startsWith(ACTIVE_WORK_OBJECT_HISTORY_PREFIX) && !text.startsWith(STEERING_HISTORY_PREFIX) && !text.startsWith("[Sent while you were working");
}
export function replyRuntimeAllowed(snapshot: WorkspaceDevSnapshot | null): boolean {
  const agent = snapshot?.agents.find(row=>row.agentId===snapshot.selectedAgentId);
  return Boolean(agent && agent.state==="active" && agent.runtime.id==="pi"
    && agent.permissionTier==="controlled" && (!snapshot?.conversation.permissionTier || snapshot.conversation.permissionTier==="controlled"));
}
export function replyScope(snapshot: WorkspaceDevSnapshot | null): ReplyScope | null {
  if (!snapshot || typeof snapshot.workspaceId!=="string" || typeof snapshot.selectedAgentId!=="string"
    || !replyId(snapshot.resourceGeneration) || !replyId(snapshot.conversation.sessionId)
    || !Number.isSafeInteger(snapshot.conversation.revision) || snapshot.conversation.revision<0) return null;
  return {workspaceId:snapshot.workspaceId,expectedGeneration:snapshot.resourceGeneration,agentId:snapshot.selectedAgentId,
    sessionId:snapshot.conversation.sessionId,expectedConversationRevision:snapshot.conversation.revision};
}
/** Only real transcript rows. The local hidden prefix and duplicate IDs are never jump targets. */
export function visibleReplyRow(history: readonly WorkspaceDevMessage[], historyStart:number, id:string): WorkspaceDevMessage | undefined {
  if (!replyId(id) || !Number.isSafeInteger(historyStart) || historyStart<0 || historyStart>history.length) return;
  const matches=history.filter(row=>row.messageId===id);
  if (matches.length!==1 || !history.slice(historyStart).includes(matches[0]!)) return;
  const row=matches[0]!;
  return isReplyTranscriptRow(row) ? row : undefined;
}
export function isReplyTranscriptRow(row:WorkspaceDevMessage):boolean {
  return row.role==="user" ? typeof row.content==="string" && !isInternalUserText(row.content) && !!userVisibleText(row.content).trim()
    : row.role==="assistant" && typeof row.text==="string" && !!row.text.trim() && Array.isArray(row.tools) && row.tools.length===0;
}
export function replyRowAction(history: readonly WorkspaceDevMessage[], historyStart:number, id:unknown): "ready"|"too_long"|null {
  if (!replyId(id)) return null;
  const row=visibleReplyRow(history,historyStart,id);
  return row ? replyActionForRow(row) : null;
}
export function replyActionForRow(row:WorkspaceDevMessage): "ready"|"too_long"|null {
  if (!replyId(row.messageId) || row.role==="tool" || !isReplyTranscriptRow(row)) return null;
  const text=row.role==="user"?row.content:row.text;
  if (encoder.encode(text).length>REPLY_SOURCE_BYTES) return "too_long";
  return row.canReply===true?"ready":null;
}
/** A verified projection can describe a message not in the loaded window; only an
 * actual unique, visible row of the matching role is a jump target. */
export function replyTargetLocation(reference:AvailableReply, target:{row:WorkspaceDevMessage;index:number}|null|undefined,
  historyStart:number,historyLength:number):"not_loaded"|"invalid"|"earlier"|"visible" {
  if (target===undefined) return "not_loaded";
  if (!target || !isReplyTranscriptRow(target.row) || target.row.role!==reference.sourceRole || target.row.messageId!==reference.messageId) return "invalid";
  if (target.index<historyStart) return "earlier";
  return target.index<historyStart+historyLength?"visible":"not_loaded";
}
/** Ignore projection metadata in the Desk-only history cut witness. */
export function replyHistoryBoundary(row:WorkspaceDevMessage|undefined):string {
  if (!row) return "";
  const {messageId,canReply,replyTo,...body}=row;
  return JSON.stringify(body);
}

/** Other screens and a view awaiting refresh never own a reply projection. */
export function withoutReplyProjection(snapshot:WorkspaceDevSnapshot):WorkspaceDevSnapshot {
  const c=snapshot.conversation;
  if (c.replyIndex===undefined && c.canSendReply===undefined
    && !c.history.some(row=>row.replyTo!==undefined || row.messageId!==undefined || row.canReply!==undefined)) return snapshot;
  const {replyIndex,canSendReply,...conversation}=c;
  return {...snapshot,conversation:{...conversation,history:c.history.map(({replyTo,messageId,canReply,...row})=>row)}};
}
