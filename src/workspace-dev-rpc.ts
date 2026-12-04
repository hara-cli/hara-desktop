import { WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY } from "./workspace-native-zero-connection.ts";
import { currentClientLocale, WorkspacePublicRpcError } from "./core-i18n.ts";
import { parseWorkspaceAssistantPreview, type WorkspaceAssistantPreview } from "./assistant-preview.ts";
import { FOLDER_ACCESS_CAPABILITY } from "./workspace-folder-grants.ts";
import { QUESTION_WITHDRAWAL_CAPABILITY } from "./workspace-interaction-lifecycle.ts";
import { RATE_LIMIT_WAIT_CAPABILITY } from "./workspace-rate-limit.ts";
import { CLAUDE_OUTCOME_CAPABILITY } from "./claude-outcome.ts";
import { RUNTIME_ADMISSION_REASONS_CAPABILITY } from "./runtime-failure.ts";
import { PAUSED_CLOSEOUT_CAPABILITY } from "./workspace-paused-closeout.ts";
import { LIVE_TRACE_CAPABILITY, LIVE_TRACE_PLAN_CAPABILITY, REASONING_SUMMARY_CAPABILITY } from "./workspace-live-trace.ts";
import { parseMessageTimingInput, type MessageTimingInput } from "./message-timing.ts";
import { CONVERSATION_DIAGNOSTICS_CAPABILITY } from "./runtime-stage-events.ts";
import { loadAppearance } from "./violet-appearance.ts";
import { CHAT_WORK_CAPABILITY, CHAT_WORK_COMMANDS_CAPABILITY } from "./workspace-chat-work.ts";
import { CHAT_WORK_WEB_SEARCH_CAPABILITY, LIVE_WEB_SEARCH_CAPABILITY } from "./workspace-web-search.ts";
import { REPLY_TO_CAPABILITY } from "./workspace-reply-to.ts";
import { FILE_PREVIEW_CAPABILITY, previewFormats, type PreviewFormat } from "./workspace-file-preview.ts";
import { CHAT_WORK_SUBTASKS_CAPABILITY, LIVE_SUBTASKS_CAPABILITY } from "./workspace-chat-subtasks.ts";
import { FILE_LINKS_CAPABILITY, opaqueFileLinkId } from "./workspace-file-links.ts";
import type { WorkspaceDevRpc } from "./workspace-dev-state";
import { WorkspaceRpcWaitError, WorkspaceViewError } from "./workspace-dev-errors.ts";
import { DEFAULT_RUNTIME_PLATFORM, parseRuntimePlatform, RUNTIME_READ_SCOPE_CAPABILITY, type WorkspaceRuntimePlatform } from "./runtime-platform.ts";
// The local trial pins the Core that fixes live trace view ownership.
const ENABLE_LIVE_TRACE = true;

export interface WorkspaceDevConnection { port: number; token: string; instanceId: string; root: string; syntheticOnly: boolean; executionMode?: "synthetic" | "ark-real-key" | "workspace" }
/** One listener per socket, bounded pending requests, no token persistence/logging or legacy fallback. */
export class WorkspaceDevConnectionClient implements WorkspaceDevRpc {
  private serial = 0;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  private readonly socket: WebSocket;
  private readonly onDisconnect: () => void;
  private readonly realKey: boolean;
  private readonly production: boolean;
  private onChanged: (workspaceId: string, agentId?: string) => void = () => {};
  private capabilities = new Set<string>();
  private initialization = 0;
  private negotiatedPreview: PreviewFormat[] = [];
  private previewBindingId: string | null = null;
  private onPreview: (value: WorkspaceAssistantPreview | null) => void = () => {};
  private onLiveTrace: (value: unknown) => void = () => {};
  private clock: { offset: number; errorMs: number } | null = null;
  private platform: WorkspaceRuntimePlatform = DEFAULT_RUNTIME_PLATFORM;
  constructor(info: WorkspaceDevConnection, onDisconnect: () => void) {
    this.onDisconnect = onDisconnect;
    this.realKey = info.syntheticOnly === false && info.executionMode === "ark-real-key";
    this.production = info.syntheticOnly === false && info.executionMode === "workspace";
    if (!Number.isSafeInteger(info.port) || info.port < 1 || info.port > 65535 || !/^[a-f0-9]{64}$/.test(info.token)
      || (!this.realKey && !this.production && info.syntheticOnly !== true) || (info.syntheticOnly === true && info.executionMode && info.executionMode !== "synthetic")) throw new WorkspaceViewError("ws.rpc.contractMismatch");
    this.socket = new WebSocket(`ws://127.0.0.1:${info.port}`);
    this.socket.addEventListener("message", event => {
      if (this.socket.readyState !== WebSocket.OPEN) return;
      let value: { id?: number; method?: string; params?: { workspaceId?: string; agentId?: string }; result?: unknown; error?: { message?: string; code?: number; data?: { archiveReason?: unknown; code?: unknown; params?: unknown; technicalDetail?: unknown } } };
      try { value = JSON.parse(String(event.data)); } catch { return; }
      if (value.method === "workspace.assistant.preview") {
        if (this.capabilities.has("workspace.assistant-preview.v1")) { const frame = parseWorkspaceAssistantPreview(value.params); if (frame) this.onPreview(frame); } return;
      }
      if (value.method === "workspace.live-trace") {
        if (this.capabilities.has(LIVE_TRACE_CAPABILITY)) this.onLiveTrace(value.params);
        return;
      }
      if (value.method === "workspace.changed" && typeof value.params?.workspaceId === "string") { this.onChanged(value.params.workspaceId, typeof value.params.agentId === "string" ? value.params.agentId : undefined); return; }
      const pending = value.id === undefined ? undefined : this.pending.get(value.id); if (!pending || value.id === undefined) return;
      this.pending.delete(value.id); clearTimeout(pending.timer);
      if (value.error) {
        const reason = value.error.data?.archiveReason;
        const archiveReason = typeof reason === "string" && ["archive_confirmation_required", "archive_drain_timeout", "archive_cleanup_failed", "archive_schedule_rollback_failed"].includes(reason) ? reason : undefined;
        pending.reject(Object.assign(new WorkspacePublicRpcError(value.error.code, value.error.data, value.error.message ?? "Workspace request failed"), { ...(archiveReason ? { archiveReason } : {}) }));
      } else pending.resolve(value.result);
    });
    this.socket.addEventListener("close", () => {
      this.capabilities.clear(); this.negotiatedPreview = []; this.previewBindingId = null; this.clock = null; this.platform = DEFAULT_RUNTIME_PLATFORM; this.onPreview(null); this.onLiveTrace(null);
      for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new WorkspaceViewError("ws.rpc.disconnected")); }
      this.pending.clear(); this.onDisconnect();
    });
  }
  async initialize(token: string, fileLinkBindingId?: string, privateChat = false, nativePreviewFormats?: readonly PreviewFormat[]): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) throw new WorkspaceViewError("ws.rpc.localClosed");
    if (this.socket.readyState !== WebSocket.OPEN) await new Promise<void>((resolve, reject) => {
      const clean = () => { clearTimeout(timer);this.socket.removeEventListener("open", opened);this.socket.removeEventListener("error", failed);this.socket.removeEventListener("close", failed); };
      const opened = () => { clean();resolve(); };
      const failed = () => { clean();reject(new WorkspaceViewError("ws.rpc.connectFailed")); };
      const timer = setTimeout(failed, 10000);this.socket.addEventListener("open", opened, { once: true });this.socket.addEventListener("error", failed, { once: true });this.socket.addEventListener("close", failed, { once: true });
    });
    const initialization = ++this.initialization;
    this.capabilities.delete(REPLY_TO_CAPABILITY);
    this.capabilities.delete(FILE_PREVIEW_CAPABILITY); this.negotiatedPreview = []; this.previewBindingId = null;
    this.capabilities.delete(RUNTIME_ADMISSION_REASONS_CAPABILITY);
    this.capabilities.delete(WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY);
    this.capabilities.delete(CHAT_WORK_WEB_SEARCH_CAPABILITY);
    this.capabilities.delete(CHAT_WORK_SUBTASKS_CAPABILITY);
    this.capabilities.delete(RUNTIME_READ_SCOPE_CAPABILITY);
    this.platform = parseRuntimePlatform(this.platform);
    const clearedWeb = this.capabilities.delete(LIVE_WEB_SEARCH_CAPABILITY);
    const clearedSubtasks = this.capabilities.delete(LIVE_SUBTASKS_CAPABILITY);
    if (clearedWeb || clearedSubtasks) this.onLiveTrace(null);
    const publicLiveTrace = ENABLE_LIVE_TRACE && this.production;
    const fileLinks = this.production && opaqueFileLinkId(fileLinkBindingId);
    const localPrivate = this.production && privateChat;
    const offeredPreview = fileLinks && localPrivate ? previewFormats(nativePreviewFormats) : [];
    const result = await this.request<{
      capabilities: string[];
      syntheticOnly: boolean;
      executionMode?: string;
      runtimePlatform?: unknown;
      filePreviewFormats?: unknown;
    }>("initialize", {
      token,
      ...(publicLiveTrace ? { liveTraceReasoningSummary: loadAppearance().showReasoningSummary !== false } : {}),
      ...(fileLinks ? { fileLinkBindingId } : {}),
      ...(offeredPreview.length ? {filePreviewFormats:offeredPreview} : {}),
      clientCapabilities: [
        "workspace.extensions.manager.v1",
        "workspace.extensions.owner-review.v1",
        "workspace.assistant-preview.v1",
        FOLDER_ACCESS_CAPABILITY,
        PAUSED_CLOSEOUT_CAPABILITY,
        RATE_LIMIT_WAIT_CAPABILITY,
        QUESTION_WITHDRAWAL_CAPABILITY,
        ...(this.production ? [CONVERSATION_DIAGNOSTICS_CAPABILITY, WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY, RUNTIME_READ_SCOPE_CAPABILITY] : []),
        ...(ENABLE_LIVE_TRACE ? [LIVE_TRACE_CAPABILITY] : []),
        ...(publicLiveTrace ? [REASONING_SUMMARY_CAPABILITY, LIVE_TRACE_PLAN_CAPABILITY] : []),
        ...(fileLinks ? [FILE_LINKS_CAPABILITY] : []),
        ...(offeredPreview.length ? [FILE_PREVIEW_CAPABILITY] : []),
        ...(localPrivate && ENABLE_LIVE_TRACE ? [LIVE_WEB_SEARCH_CAPABILITY, LIVE_SUBTASKS_CAPABILITY] : []),
        ...(localPrivate ? [REPLY_TO_CAPABILITY, CHAT_WORK_CAPABILITY, CHAT_WORK_COMMANDS_CAPABILITY, CHAT_WORK_WEB_SEARCH_CAPABILITY, CHAT_WORK_SUBTASKS_CAPABILITY, CLAUDE_OUTCOME_CAPABILITY, RUNTIME_ADMISSION_REASONS_CAPABILITY] : []),
      ],
    });
    if (initialization !== this.initialization || this.socket.readyState !== WebSocket.OPEN)
      throw new WorkspaceViewError("ws.rpc.disconnected");
    const capabilities = Array.isArray(result.capabilities) && result.capabilities.length <= 128
      && result.capabilities.every(value => typeof value === "string" && /^[a-z][a-z0-9.-]{0,100}$/.test(value)) ? result.capabilities : [];
    if (this.production ? !capabilities.includes("workspace.v1") || result.syntheticOnly !== false || result.executionMode !== "workspace"
      : !capabilities.includes("workspace.local-dev.v2") || (this.realKey
      ? result.syntheticOnly !== false || result.executionMode !== "ark-real-key" || !capabilities.includes("workspace.real-key-slice.v1")
      : result.syntheticOnly !== true || (result.executionMode && result.executionMode !== "synthetic"))) {
      this.close(); throw new WorkspaceViewError("ws.rpc.unsupportedDev"); }
    const echoed=previewFormats(result.filePreviewFormats);
    this.negotiatedPreview=capabilities.includes(FILE_PREVIEW_CAPABILITY) && capabilities.includes(FILE_LINKS_CAPABILITY)
      && echoed.every(f=>offeredPreview.includes(f)) ? echoed : [];
    const readScopeOffered = this.production && result.runtimePlatform !== undefined
      && parseRuntimePlatform(result.runtimePlatform).writeProtection === "seatbelt";
    this.capabilities = new Set(capabilities.filter(capability =>
      (capability !== LIVE_TRACE_CAPABILITY || ENABLE_LIVE_TRACE)
      && (capability !== CONVERSATION_DIAGNOSTICS_CAPABILITY || this.production)
      && (capability !== WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY || this.production)
      && (![REASONING_SUMMARY_CAPABILITY, LIVE_TRACE_PLAN_CAPABILITY].includes(capability)
        || (publicLiveTrace && capabilities.includes(LIVE_TRACE_CAPABILITY)))
      && (capability !== FILE_LINKS_CAPABILITY || fileLinks)
      && (capability !== REPLY_TO_CAPABILITY || localPrivate)
      && (capability !== FILE_PREVIEW_CAPABILITY || this.negotiatedPreview.length>0)
      && (capability !== CHAT_WORK_CAPABILITY || localPrivate)
      && (capability !== CLAUDE_OUTCOME_CAPABILITY || localPrivate)
      && (capability !== RUNTIME_ADMISSION_REASONS_CAPABILITY || localPrivate)
      && (capability !== RUNTIME_READ_SCOPE_CAPABILITY || readScopeOffered)
      && (capability !== CHAT_WORK_COMMANDS_CAPABILITY || (localPrivate && capabilities.includes(CHAT_WORK_CAPABILITY)))
      && (capability !== CHAT_WORK_WEB_SEARCH_CAPABILITY || (localPrivate && capabilities.includes(CHAT_WORK_CAPABILITY)))
      && (capability !== CHAT_WORK_SUBTASKS_CAPABILITY || (localPrivate && capabilities.includes(CHAT_WORK_CAPABILITY)))
      && (capability !== LIVE_WEB_SEARCH_CAPABILITY || (localPrivate && ENABLE_LIVE_TRACE && capabilities.includes(LIVE_TRACE_CAPABILITY)))
      && (capability !== LIVE_SUBTASKS_CAPABILITY || (localPrivate && ENABLE_LIVE_TRACE && capabilities.includes(LIVE_TRACE_CAPABILITY)))));
    if (this.negotiatedPreview.length && opaqueFileLinkId(fileLinkBindingId)) this.previewBindingId = fileLinkBindingId;
    this.platform = parseRuntimePlatform(result.runtimePlatform, this.capabilities.has(RUNTIME_READ_SCOPE_CAPABILITY));
    if (this.capabilities.has("workspace.message-timing.v1")) {
      const began = performance.now();
      try {
        const value = await this.request<{ hostAtMs: number }>("workspace.message-timing.clock", {}), ended = performance.now();
        const errorMs = Math.ceil((ended - began) / 2);
        if (parseMessageTimingInput({ hostAtMs: value?.hostAtMs, errorMs }) && errorMs <= 1000)
          this.clock = { offset: value.hostAtMs - (began + ended) / 2, errorMs };
      } catch { /* Optional timing never prevents a connection. */ }
    }
  }
  filePreviewFormats(): readonly PreviewFormat[] { return [...this.negotiatedPreview]; }
  filePreviewBinding(): { bindingId:string; formats:PreviewFormat[] } | null {
    return this.socket.readyState===WebSocket.OPEN && this.previewBindingId && this.capabilities.has(FILE_PREVIEW_CAPABILITY)
      ? {bindingId:this.previewBindingId,formats:[...this.negotiatedPreview]} : null;
  }
  setAssistantPreviewListener(listener: (value: WorkspaceAssistantPreview | null) => void): void { this.onPreview = listener; }
  setLiveTraceListener(listener: (value: unknown) => void): void { this.onLiveTrace = listener; }
  setChangedListener(listener: (workspaceId: string, agentId?: string) => void): void { this.onChanged = listener; }
  supportsCapability(capability: string): boolean { return this.capabilities.has(capability); }
  runtimePlatform(): WorkspaceRuntimePlatform { return this.platform; }
  timingNow(): MessageTimingInput | null {
    return this.clock ? { hostAtMs: performance.now() + this.clock.offset, errorMs: this.clock.errorMs } : null;
  }
  request<T>(method: string, params: Record<string, unknown>): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new WorkspaceViewError("ws.rpc.notConnected"));
    return new Promise<T>((resolve, reject) => {
      const id = ++this.serial;
      const credentialMutation = (method === "workspace.connection.add" || method === "workspace.connection.edit")
        && this.capabilities.has("workspace.credential-storage.v1");
      const timer = setTimeout(() => { this.pending.delete(id); reject(new WorkspaceRpcWaitError(method)); }, credentialMutation ? 35000 : 15000);
      this.pending.set(id, { resolve: value => resolve(value as T), reject, timer });
      const timing = this.timingNow();
      const payload = timing && ["workspace.session.send", "workspace.session.resume", "workspace.session.answer"].includes(method) ? { ...params, timing } : params;
      try { this.socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params: method === "initialize" || this.capabilities.has("workspace.i18n.v1") ? { ...payload, clientLocale: currentClientLocale() } : payload })); }
      catch { clearTimeout(timer); this.pending.delete(id); reject(new WorkspaceViewError("ws.rpc.transportLost")); }
    });
  }
  close(): void { this.socket.close(); }
}
