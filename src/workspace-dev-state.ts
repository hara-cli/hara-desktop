import { WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY, agentRequiresWorkspaceConnection } from "./workspace-native-zero-connection.ts";
export { agentRequiresWorkspaceConnection } from "./workspace-native-zero-connection.ts";
import { mainPermissionUpgrade, sameMainPermissionUpgrade, type MainPermissionUpgradeTarget } from "./workspace-main-permission-upgrade.ts";
import { REPLY_TO_CAPABILITY, isReplyBody, readReplyIndex, readReplyReference, replyHistoryBoundary, withoutReplyProjection, replyId,
  replyRowAction, replyRuntimeAllowed, replyScope, visibleReplyRow, type ReplySelection, type ReplyScope } from "./workspace-reply-to.ts";
import { FILE_PREVIEW_CAPABILITY, previewFormats, splitPreviewWork, type PreviewAuthority, type PreviewCandidate, type PreviewFormat } from "./workspace-file-preview.ts";
import { PAUSED_CLOSEOUT_CAPABILITY } from "./workspace-paused-closeout.ts";
import { RATE_LIMIT_WAIT_CAPABILITY, readRateLimit } from "./workspace-rate-limit.ts";
import { approvalExpired, closedInteractions, INTERACTION_LIFECYCLE, QUESTION_WITHDRAWAL_CAPABILITY } from "./workspace-interaction-lifecycle.ts";
import { workspaceQuestionDetails, type WorkspaceQuestionDecision } from "./workspace-question-details.ts";
import { DEFAULT_RUNTIME_PLATFORM, parseRuntimeReadScope, RUNTIME_READ_SCOPE_CAPABILITY, type RuntimeReadScope, type WorkspaceRuntimePlatform } from "./runtime-platform.ts";
import { CONNECTION_PROBE_CAPABILITY, connectionProbeScope, connectionProbeKey, readConnectionProbe,
  type ConnectionProbeScope, type ConnectionProbeResult } from "./workspace-connection-probe.ts";
import { workspaceErrorState } from "./core-i18n.ts";
import { workspaceMediaMimeAllowed } from "./workspace-media.ts";
import type { WorkspaceMedia, WorkspaceMediaDescription } from "./workspace-media";
import { LocalWaitClock, waitScope } from "./wait-timing.ts";
import { CLAUDE_OUTCOME_CAPABILITY } from "./claude-outcome.ts";
import { RUNTIME_ADMISSION_REASONS_CAPABILITY } from "./runtime-failure.ts";
import { parseContextCompactions, type ContextCompactionView } from "./context-compaction.ts";
import { parseWorkspaceAssistantPreview, type WorkspaceAssistantPreview } from "./assistant-preview.ts";
import { FOLDER_ACCESS_CAPABILITY, FOLDER_DECISIONS, FOLDER_GRANTS_CAPABILITY, folderDecisionResult, folderGrantView,
  parseFolderAccessRequest, validFolderPath, type FolderAccessScope, type FolderDecision, type FolderDecisionResult,
  type FolderGrantChange, type FolderGrantScope, type FolderGrantView } from "./workspace-folder-grants.ts";
import { LIVE_TRACE_CAPABILITY, LIVE_TRACE_PLAN_CAPABILITY, REASONING_SUMMARY_CAPABILITY, matchesLiveTrace, parseWorkspaceLiveTrace,
  type WorkspaceLiveTrace } from "./workspace-live-trace.ts";
import { loadAppearance } from "./violet-appearance.ts";
import type { MessageTimingInput } from "./message-timing.ts";
import { CHAT_WORK_CAPABILITY, CHAT_WORK_COMMANDS_CAPABILITY, chatWorkReferenceId, parseConversationWork, type ConversationWork } from "./workspace-chat-work.ts";
import { CHAT_WORK_WEB_SEARCH_CAPABILITY, LIVE_WEB_SEARCH_CAPABILITY } from "./workspace-web-search.ts";
import { CHAT_WORK_SUBTASKS_CAPABILITY, LIVE_SUBTASKS_CAPABILITY } from "./workspace-chat-subtasks.ts";
import { FILE_LINKS_CAPABILITY, fileLinkSource, opaqueFileLinkId, type SavedFileLinkSource } from "./workspace-file-links.ts";
import { parseMessageTimingReport, type MessageTimingReport } from "./message-timing.ts";
import { mcpReviewList, mcpReviewDetail, type McpReviewList, type McpReviewDetail } from "./workspace-mcp-review.ts";
import { extensionView, type ExtensionChange, type ExtensionProposal, type WorkspaceExtensionsView } from "./workspace-extensions.ts";
import type { RuntimeVersionStatus } from "./runtime-version-drift.ts";
import { CONVERSATION_DIAGNOSTICS_CAPABILITY, parseConversationDiagnostic, parseRuntimeDiagnosticReceipt, parseRuntimeStageReports,
  sameRuntimeStageIdentity, type ConversationDiagnosticRecord, type RuntimeDiagnosticReceipt, type RuntimeStageReport } from "./runtime-stage-events.ts";
// Pure view state for the opt-in native Workspace Dev. A view/default is never execution authority.
import { runtimeProxyView, type WorkspaceRuntimeProxyView } from "./workspace-runtime-proxy.ts";
import { ONBOARDING_CAPABILITY, ONBOARDING_STEPS_READY, onboardingView, type OnboardingFields, type OnboardingProgress } from "./workspace-onboarding-state.ts";
import { WorkspaceRpcWaitError, WorkspaceViewError } from "./workspace-dev-errors.ts";
import { CREATE_BATCH_CAPABILITY, CREATE_BATCH_LIMIT, createBatchView, type CreateBatchRow, type CreateBatchView } from "./workspace-create-batch.ts";
import { connectionRecoveryRun, connectionRecoveryReason, nativeSessionOriginAttempt, workspaceRecoveryIdentity } from "./workspace-resume.ts";
import type { UpdatePreferences } from "./workspace-updater-state";
import type { AgentRuntimeId, AgentRuntimeOption } from "./client";
import { agentAccent, agentAvatarStyle, type AgentAccent, type AgentAvatarStyle } from "./agent-visual.ts";
export interface WorkspaceDevRpc { request<T>(method: string, params: Record<string, unknown>): Promise<T>; supportsCapability?(capability: string): boolean; filePreviewBinding?(): {bindingId:string;formats:PreviewFormat[]}|null; setAssistantPreviewListener?(listener: (value: WorkspaceAssistantPreview | null) => void): void; setLiveTraceListener?(listener: (value: unknown) => void): void; timingNow?(): MessageTimingInput | null; runtimePlatform?(): WorkspaceRuntimePlatform }
export interface WorkspaceTaskRecord { taskId: string; objective: string; status: string; colleague: string }
export interface WorkspaceInheritanceView { state: "not_needed" | "pending" | "verified" | "rolled_back"; handoff: boolean }
export interface WorkspaceDevDirectory { revision: number; activeWorkspaceId: string | null;
  workspaces: { workspaceId: string; label: string; labelSource?: "default"; labelKey?: "core.name.workspace"; role: string; active: boolean; kind?: "personal" | "team" }[]; syntheticOnly: boolean; executionMode?: "synthetic" | "ark-real-key" | "workspace" }
export type RuntimePermissionTier = "full-protected" | "controlled";
export interface WorkspaceDevAgent { titleSource?: "default"; titleKey?: "core.name.orchestrator"; agentId: string; username?: string; kind: "main" | "colleague"; state: string;
  configRevision?: number; agentEpoch?: number; description?: string; permissionTier?: RuntimePermissionTier; readScope?: RuntimeReadScope;
  /** Core decision B: the stored tier cannot run on this Host platform until the user switches it. */
  permissionTierUnavailable?: true;
  archivedAt?: string; pausedScheduleCount?: number;
  /** Core's immutable creation colour, projected at the top level. */
  readonly initialAccent?: string;
  identity: { displayName: string; title?: string; shortTitle?: string; emoji?: string; avatar?: string; accent?: string; character?: string; avatarStyle?: AgentAvatarStyle }; runtime: { id: string; label: string; available: boolean }; brand?: "hara" }
/** Renderer edits only fields admitted by the current public persona RPC. Unchanged fields stay absent. */
export interface WorkspaceAgentProfilePatch { displayName?: string; title?: string; emoji?: string; avatar?: string; accent?: AgentAccent; avatarStyle?: AgentAvatarStyle }
export interface ColleagueCreateDraft { username: string; displayName: string; title: string; instructions: string;
  project: string; runtimeId: AgentRuntimeId; permissionTier: RuntimePermissionTier }
export type WorkspaceDevApproval = { id: string; workspaceId: string; resourceGeneration: string; agentId: string; expiresAt: string; requestedAt?: string;
  channelId?: string;
  status?: "pending" | "approved" | "rejected" | "expired"; risk?: "high" | "normal"; paid?: boolean; externalSend?: boolean; destructive?: boolean;
} & ({ kind?: "agent_create"; draft: ColleagueCreateDraft; projectOptions?: string[]; catalogRevision?: number }
  | { kind: "extension_call"; draft: { sourceName: string; toolName: string; target: string; action: "read" | "exec" } }
  | { kind: "instruction_update"; draft: { file: "AGENTS.md" | "CLAUDE.md" | "CLAUDE.local.md"; previousSha256: string | null; content: string } }
  | { kind: "memory_promote"; draft: { scope: "project" | "global"; content: string } }
  | { kind: "group_create"; draft: { name: string; memberIds: string[]; memberNames: string[] }; catalogRevision: number; channelRevision: number }
  | { kind: "schedule_create"; draft: { title: string; task: string; timing: string; tz: string } });
export interface WorkspaceDevArchiveStatus { workspaceId: string; resourceGeneration: string; agentId: string; configRevision: number; agentEpoch: number; scheduledTasks: number;
  runs: { runId: string; taskId: string; title: string; kind: "chat" | "group"; state: "running" | "draining" }[] }
export type WorkspaceDevMessage = ({ role: "user"; content: string } | { role: "assistant"; text: string; tools: string[]; fileLinkSource?: unknown }
  | { role: "tool"; results: { id: string; name: string; content: string; isError: boolean }[] }) & { createdAt?: string; messageId?: unknown; canReply?: unknown; replyTo?: unknown };
export type WorkspaceQuestionConversation = Pick<WorkspaceDevSnapshot["conversation"], "state" | "taskState" | "pendingQuestion" | "pendingInteractions" | "resumeAdmission" | "blockReason">;
export interface WorkspaceDevQuestion { id: string; reason: "lookup_missing" | "lookup_ambiguous" | "tool_problem" | "budget_warning" | "runaway_guard" | "explicit";
  messageKey?: `core.question.${WorkspaceDevQuestion["reason"]}`; question: string; options: string[]; optionDetails?: unknown; taskId: string; runId: string; step?: string; header?: string; intent?: "rename_target";
  failures?: unknown; choices?: unknown; headingTarget?: unknown; why?: unknown; missing?: unknown; checked?: unknown; canContinueWithAssumption?: true }
/** Core unified interaction (workspace.interaction.v2). pendingQuestion remains the sync legacy shape. */
export type WorkspaceDevInteraction =
  | { requestId: string; kind: "ask_user_question"; delivery: "sync" | "async"; questions: { question: string; header?: string; options: string[]; optionDetails?: unknown }[];
    metadata: Pick<WorkspaceDevQuestion, "reason" | "intent" | "taskId" | "runId" | "failures" | "choices" | "headingTarget" | "why" | "missing" | "checked" | "canContinueWithAssumption"> & { canFollowUp?: true } }
  | { requestId: string; kind: "permission"; delivery: "sync"; action: string; summary: string; requestedAt?: string; expiresAt?: string; metadata: { runId: string } }
  | { requestId: string; kind: "plan_review"; delivery: "sync"; plan: string; metadata: { taskId: string; runId: string } };
export type WorkspaceDevAsyncAsk = Extract<WorkspaceDevInteraction, { kind: "ask_user_question" }>;
/** Non-blocking asks only. They never replace or lock the composer; an older Core simply sends none. */
export function workspaceAsyncAsks(conversation: { pendingInteractions?: WorkspaceDevInteraction[] } | null | undefined): WorkspaceDevAsyncAsk[] {
  return (conversation?.pendingInteractions ?? []).filter((row): row is WorkspaceDevAsyncAsk => row.kind === "ask_user_question" && row.delivery === "async");
}
export function canFollowUpQuestion(conversation: WorkspaceDevSnapshot["conversation"], questionId: string): boolean {
  const pending = conversation.pendingQuestion;
  return Boolean(conversation.runId
    && (!pending || pending.reason === "explicit" || pending.reason === "lookup_ambiguous")
    && conversation.pendingInteractions?.some(row => row.kind === "ask_user_question" && row.requestId === questionId
      && row.metadata.runId === conversation.runId && row.metadata.canFollowUp === true
      && (row.metadata.reason === "explicit" || row.metadata.reason === "lookup_ambiguous")
      && (row.delivery === "async" || row.delivery === "sync" && pending?.id === row.requestId && pending.runId === row.metadata.runId))
    && !closedInteractions(conversation.closedInteractions, undefined, true).some(row => row.requestId === questionId));
}
export interface WorkspaceRecoveryQuestion {
  id: string;
  reason: WorkspaceDevQuestion["reason"];
  messageKey?: WorkspaceDevQuestion["messageKey"];
  canContinue: boolean;
  failures?: unknown; choices?: unknown; headingTarget?: unknown;
}
export interface WorkspaceDevSnapshot { workspaceId: string; resourceGeneration: string;
  /** Agent catalog revision (Core snapshot), the G2 `expectedCatalogRevision`. */
  agentRevision?: number; label: string; labelSource?: "default"; labelKey?: "core.name.workspace"; selectedAgentId: string;
  runtimeOptions?: AgentRuntimeOption[];
  colleagueHome?: { path: string; legacyPath: string; created: boolean; available: boolean; memoryScope: "private"; codexMigrationPending: boolean };
  colleagueLimit?: number;
  inheritance?: WorkspaceInheritanceView;
  agents: WorkspaceDevAgent[]; syntheticOnly: boolean; executionMode?: "synthetic" | "ark-real-key" | "workspace";
  runtimes?: { builtIn: string; options: { runtimeId: string; label: string; installed: boolean; registered: boolean; version: string | null; state: string; generalAgentDriverAvailable: boolean; use?: RuntimeUse; unavailableReason?: string; path?: string; fingerprint?: string | null; source?: string; loginSource?: RuntimeLoginSource; manualInstallation?: { url: string }; compatibilityMessage?: string; extensionsIsolation?: "inherited"; versionStatus?: RuntimeVersionStatus }[];
    operations: { id: string; runtimeId: string; state: string }[]; detection?: { running: boolean; completedAt: string | null; incomplete: string[] } };
  budget?: { maxTokens: number; maxRequests: number; requests: number; inputTokens: number; outputTokens: number; uncertainReservedTokens: number; paused: boolean };
  connections: { revision: number; defaultConnectionId: string | null; activeConnectionId?: string | null; readOnly?: boolean; recovered?: boolean; migrationPending?: boolean; unavailable?: boolean; connections: WorkspaceModelConnection[] };
  /** Account-native, read-only projection from Core. Absent on older Core means unknown. */
  accountUsage?: { agentId: string; state: "ok" | "limit_reached" | "parse_unavailable";
    view: { runtimeId: string; connectionId: string | null; scope: string; authority: string | null;
      availability: "available" | "exhausted" | "unknown"; fresh: boolean; fetchedAt: string | null; resetAt: string | null } }[];
  approvals: WorkspaceDevApproval[]; conversation: { replyIndex?: unknown; canSendReply?: unknown; revision: number; state: string; sessionId: string; taskId: string | null; runId: string | null;
    taskState: string | null; objective: string; history: WorkspaceDevMessage[]; pastTaskCount: number; updatedAt?: string; unreadCount?: number;
    usage: { modelCalls: number; inputTokens: number; outputTokens: number }; runUsage: { modelCalls: number; inputTokens: number; outputTokens: number };
    completion: { state: string; evidence?: string[] } | null; blockReason?: string | null; pendingQuestion?: WorkspaceDevQuestion | null; recoveryQuestion?: WorkspaceRecoveryQuestion | null;
    pendingInteractions?: WorkspaceDevInteraction[];
    closedInteractions?: unknown;
    folderAccessRequest?: unknown;
    nativeSessionFailure?: unknown;
    providerOutcome?: unknown;
    runtimeProviderOutcome?: unknown;
    pausedCloseout?: unknown;
    rateLimit?: unknown;
    connectionRecovery?: unknown;
    providerRequestRejection?: unknown;
    runtimeStages?: RuntimeStageReport[];
    liveTrace?: unknown;
    messageTimings?: MessageTimingReport[];
    contextCompactions?: ContextCompactionView[];
    permissionTier?: RuntimePermissionTier;
    readScope?: RuntimeReadScope;
    nativeRisks?: { id: string; runId: string; kind: "outside-workspace-delete" | "external-publish"; state: "observed"; at: string }[];
    nativeSession?: { runtimeId: "codex" | "pi" | "claude"; revision: number; status: "empty" | "ready" | "recovery_needed" | "new_session_required";
      contextTokens: number | null; contextLimit: number | null; lastAttempt: { input: number; output: number; cachedInput: number }; lastResetRequestId: string | null };
    resumeAdmission?: { allowed: boolean; reason: string | null } } }
interface PendingMessage { method: "workspace.session.send" | "workspace.session.resume" | "workspace.session.answer" | "workspace.session.decide" | "workspace.session.resumeWithConnection" | "workspace.session.follow-up-question"; payload: Record<string, unknown>;
  message: string; state: "sending" | "unknown"; replySession?: string; replyViewEpoch?: number; expectedRunId?: string; fromDraft?: boolean; replacedRecoveryIdentity?: string | null }
export type WorkspaceSessionRestart = "keep" | "fresh";
export type RuntimeLoginSource = "host" | "isolated";
/** Core runtime-form projection; absent on an older Core. Only "ready" is execution authority. */
export type RuntimeUse = "ready" | "confirm_first_use" | "confirm_update" | "unavailable" | "detecting";
export interface WorkspaceRuntimeFormOptions { runtimeId: string; use: RuntimeUse; unavailableReason?: string; version: string | null; path: string | null;
  fingerprint: string | null; loginSource: RuntimeLoginSource; models: WorkspaceRuntimeModels["models"]; defaultModelId: string | null;
  modelSource: "live" | "official" | "engine_default" | "none"; effortSupported: boolean; selected: { modelId: string | null; effort: string | null } | null;
  revision: number; sharedWith: { agentId: string; displayName: string }[] }
export interface WorkspaceRuntimeFormInput { runtimeId: AgentRuntimeId; confirm?: { fingerprint: string; loginSource: RuntimeLoginSource };
  model?: { modelId: string; expectedRevision: number; effort: string | null } }
export interface WorkspaceRuntimeFormResult { applied: ("confirm" | "runtime" | "model")[]; failed?: { step: string; message: string; data?: { code: string; params: Record<string, string | number>; technicalDetail: string } } }
const RUNTIME_USES = ["ready", "confirm_first_use", "confirm_update", "unavailable", "detecting"];
export interface WorkspaceDevView { directory: WorkspaceDevDirectory | null; workspaceId: string | null; agentId: string | null;
  localHistoryStart: number; replyProjectionReady?: boolean; replySelection?: ReplySelection | null; replyChoosing?: boolean; replyNotice?: "stale" | "changed" | "unavailable" | null; replyFocusSerial?: number; freshTask: boolean; runtimeChanging: boolean; runtimeBlocked: boolean;
  roster: WorkspaceDevAgent[];
  workspace: WorkspaceDevSnapshot | null; draft: string; loading: boolean; sending: boolean; pendingUnknown: boolean; error: string; errorTechnicalDetail?: string; syncNotice: string; dismissedRecoveryIdentity: string | null }
export interface RuntimeApprovalCard { id: string; runtimeId: string; label: string; version: string; origin: string; sha256: string;
  maxBytes: number; expiresAt: string; target: { platform: string; arch: string }; workspaceId: string; resourceGeneration: string; viewEpoch: number }
export interface WorkspaceRuntimeModels { source?: "live" | "documented"; sourceURL?: string; sourceUrl?: string; runtimeId: string; revision: number; selectedModelId: string | null; selectedEffort?: string | null;
  models: { id: string; label: string; description?: string; recommended?: boolean; supportedReasoningEfforts?: string[]; defaultReasoningEffort?: string }[] }
export interface WorkspaceConnectionModels extends Omit<WorkspaceRuntimeModels, "runtimeId"> { connectionId: string; source: "live" | "documented" }
export interface WorkspaceModelConnection { id: string; label: string; status: string; defaultModel: string; defaultReasoning?: string | null; provider?: "openai" | "anthropic"; baseURL?: string; keySaved?: boolean; keyState?: "saved" | "invalid" | "pending"; credentialRequired?: boolean; cleanupPending?: boolean; revision?: number; credentialGeneration?: string }
interface WorkspaceConnectionInput { label: string; provider: "openai" | "anthropic"; baseURL: string; defaultModel: string; apiKey: string }
export interface LegacyConnectionPreview { id: string; label: string; provider: "openai" | "anthropic"; baseURL: string; defaultModel: string; keySaved: boolean; source: string }
/** Per-workspace G1 record (`workspace.defaultRuntime.get/set`, Core reply 2026-11-13). Read-only is decided by the Host. */
export interface WorkspaceDefaultRuntimeView { schemaVersion: 1; workspaceId: string; defaultRuntimeId: string | null; revision: number; readOnly: boolean; recovered: boolean }
export function defaultRuntimeView(raw: unknown, workspaceId: string): WorkspaceDefaultRuntimeView {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
  if (!value || value.schemaVersion !== 1 || value.workspaceId !== workspaceId || !Number.isSafeInteger(value.revision) || !(value.defaultRuntimeId === null || typeof value.defaultRuntimeId === "string")
    || typeof value.readOnly !== "boolean" || typeof value.recovered !== "boolean") throw new WorkspaceViewError("ws.notice.invalidView");
  return { schemaVersion: 1, workspaceId, defaultRuntimeId: value.defaultRuntimeId as string | null, revision: value.revision as number, readOnly: value.readOnly, recovered: value.recovered };
}
export interface WorkspacePreferenceView { revision: number; theme: "system" | "light" | "dark"; readOnly: boolean; recovered: boolean; executionDetails?: "brief" | "detailed"; collapseDetails?: boolean; alwaysShowTimingDiagnostics?: boolean; updates?: UpdatePreferences }
export interface WorkspaceFeatureView { revision: number; workspaceId: string; schedules: { id: string; name: string; source?: string; anchor?: { conversationId: string; messageId: string; agentId: string }; schedule: { kind: string; expr?: string; display?: string; runAt?: number; everyMs?: number }; enabled: boolean; agentId?: string; task?: string; tz?: string }[]; skills: { id: string; description: string; enabled: boolean; version: string; availableVersion: string; locked: boolean; source: "global" | "private" }[];
  scheduler?: { schedules: { id: string; nextRunAt: number | null; awaitingHandoff: boolean; lastRun: { state: string; reason: string | null; occurredAt: number } | null }[] } }

export class WorkspaceDevModel {
  private view: WorkspaceDevView = { directory: null, workspaceId: null, agentId: null, localHistoryStart: 0, freshTask: false, runtimeChanging: false, runtimeBlocked: false, roster: [], workspace: null, draft: "", loading: false, sending: false, pendingUnknown: false, error: "", syncNotice: "", dismissedRecoveryIdentity: null };
  private readonly listeners = new Set<() => void>();
  readonly waitClock: LocalWaitClock;
  private readonly waitListeners = new Set<() => void>();
  subscribeWaitTiming = (listener: () => void) => { this.waitListeners.add(listener); return () => { this.waitListeners.delete(listener); }; };
  getWaitTimingSnapshot = () => this.view.workspace ? this.waitClock.get(waitScope(this.view.workspace)) : null;
  private notifyWait(): void { for (const listener of this.waitListeners) listener(); }
  private optimisticMessage: { scope: string; requestId: string; historyStart: number; text: string } | null = null;
  getOptimisticMessage = (): string | null => {
    const w = this.view.workspace, row = this.optimisticMessage;
    if (!w || !row || row.scope !== waitScope(w) || row.requestId !== this.getWaitTimingSnapshot()?.requestId) return null;
    return w.conversation.history.slice(row.historyStart).some(item => item.role === "user" && item.content === row.text) ? null : row.text;
  };
  private preview: WorkspaceAssistantPreview | null = null;
  private readonly previewListeners = new Set<() => void>();
  private previewRequest?: { key: string; epoch: number; requestId: string; runId?: string; painted: boolean };
  getAssistantPreviewSnapshot = (): WorkspaceAssistantPreview | null => this.preview;
  subscribeAssistantPreview = (listener: () => void) => { this.previewListeners.add(listener); return () => { this.previewListeners.delete(listener); }; };
  private setPreview(value: WorkspaceAssistantPreview | null): void {
    if (this.preview === value) return; this.preview = value;
    for (const listener of this.previewListeners) listener();
  }
  private liveTraceOwner?: { key: string; epoch: number; requestId: string; runId?: string };
  private liveTraceFrame: WorkspaceLiveTrace | null = null;
  private readonly liveTraceListeners = new Set<() => void>();
  private summaryEnabled = loadAppearance().showReasoningSummary !== false;
  private summaryPreferenceEpoch = 0;
  private summarySuppressedRun: string | null = null;

  filePreviewAuthority(): PreviewAuthority | null {
    const scope=this.fileLinkScope();
    const binding=this.rpc.filePreviewBinding?.();
    const formats=previewFormats(binding?.formats);
    if(!scope || this.syntheticOnly || this.executionMode!=="workspace" || this.settingsOnly
      || !this.rpc.supportsCapability?.(FILE_PREVIEW_CAPABILITY) || !opaqueFileLinkId(binding?.bindingId) || !formats.length) return null;
    return {scope:JSON.stringify([scope,binding.bindingId,formats]),bindingId:binding.bindingId,formats};
  }
  filePreviewNegotiated(): boolean { return this.filePreviewAuthority()!==null; }
  savedFilePreviewCurrent(scope:string,source:SavedFileLinkSource,text:string):boolean {
    const row=this.view.workspace?.conversation.history[source.historyIndex];
    return this.filePreviewAuthority()?.scope===scope && row?.role==="assistant" && !row.tools.length
      && row.text===text && fileLinkSource(row.fileLinkSource,source.historyIndex)?.digest===source.digest;
  }
  fileLinkScope(): string {
    const workspace = this.view.workspace;
    return workspace && !this.view.loading && !this.settingsOnly && this.rpc.supportsCapability?.(FILE_LINKS_CAPABILITY)
      ? JSON.stringify([this.epoch, this.key(), workspace.conversation.sessionId]) : "";
  }
  async fileLinkReferences(scope: string, source: SavedFileLinkSource, text: string): Promise<unknown> {
    const current = this.view.workspace;
    if (!scope || scope !== this.fileLinkScope() || !current) return null;
    const row = current.conversation.history[source.historyIndex];
    if (row?.role !== "assistant" || row.text !== text || fileLinkSource(row.fileLinkSource, source.historyIndex)?.digest !== source.digest) return null;
    const result = await this.rpc.request("workspace.file-links.references", {
      workspaceId: current.workspaceId, expectedGeneration: current.resourceGeneration,
      agentId: current.selectedAgentId, sessionId: current.conversation.sessionId, source,
    });
    return scope === this.fileLinkScope() ? result : null;
  }
  private chatWorkRevision = 0;

  chatWorkScope(): string {
    const workspace = this.view.workspace;
    return workspace && !this.view.loading && !this.settingsOnly && !this.syntheticOnly && this.executionMode === "workspace"
      && this.rpc.supportsCapability?.(CHAT_WORK_CAPABILITY)
      ? JSON.stringify([this.epoch, this.key(), workspace.conversation.sessionId, this.chatWorkRevision, this.rpc.supportsCapability?.(CHAT_WORK_WEB_SEARCH_CAPABILITY) === true, this.rpc.supportsCapability?.(CHAT_WORK_SUBTASKS_CAPABILITY) === true]) : "";
  }
  private invalidateChatWork(workspaceId: string, agentId?: string): void {
    if (workspaceId !== this.view.workspaceId || (agentId && agentId !== this.view.agentId) || !this.chatWorkScope()) return;
    this.chatWorkRevision++;
    this.update({});
  }
  private chatWorkReply(scope: string, report: RuntimeStageReport, historyIndex: number, text: string): RuntimeStageReport | undefined {
    if (!scope || scope !== this.chatWorkScope() || !Number.isSafeInteger(historyIndex) || historyIndex < report.historyStart || historyIndex >= 4000) return;
    const history = this.view.workspace?.conversation.history;
    const message = history?.[historyIndex];
    if (!history || message?.role !== "assistant" || message.tools.length || !text.trim() || message.text !== text
      || history.slice(report.historyStart + 1, historyIndex).some(item => item.role === "user")) return;
    return this.runtimeStageReports().find(row => row.state === "completed" && sameRuntimeStageIdentity(row, report));
  }
  async readChatWork(scope: string, report: RuntimeStageReport, historyIndex: number, text: string): Promise<ConversationWork | null> {
    return (await this.readChatWorkProjection(scope,report,historyIndex,text))?.work??null;
  }
  chatWorkPreviewCurrent(previewScope:string,scope:string,report:RuntimeStageReport,historyIndex:number,text:string):boolean {
    return this.filePreviewAuthority()?.scope===previewScope && !!this.chatWorkReply(scope,report,historyIndex,text);
  }
  async readChatWorkProjection(scope: string, report: RuntimeStageReport, historyIndex: number, text: string): Promise<{work:ConversationWork;candidates:{endSeq:number;candidate:PreviewCandidate}[]}|null> {
    if (!this.chatWorkReply(scope, report, historyIndex, text)) return null;
    const linkScope = this.fileLinkScope();
    const preview=this.filePreviewAuthority();
    const commands = this.rpc.supportsCapability?.(CHAT_WORK_COMMANDS_CAPABILITY) === true;
    const webSearch = this.rpc.supportsCapability?.(CHAT_WORK_WEB_SEARCH_CAPABILITY) === true;
    const subtasks = this.rpc.supportsCapability?.(CHAT_WORK_SUBTASKS_CAPABILITY) === true;
    const value = await this.rpc.request("workspace.chat-work.read", { workspaceId: report.workspaceId,
      expectedGeneration: report.resourceGeneration, agentId: report.agentId, sessionId: report.sessionId,
      runId: report.runId, attemptId: report.attemptId, historyIndex }).catch(() => null);
    const current = this.chatWorkReply(scope, report, historyIndex, text);
    if(!current || linkScope !== this.fileLinkScope() || preview?.scope!==this.filePreviewAuthority()?.scope
      || commands !== (this.rpc.supportsCapability?.(CHAT_WORK_COMMANDS_CAPABILITY) === true)
      || webSearch !== (this.rpc.supportsCapability?.(CHAT_WORK_WEB_SEARCH_CAPABILITY) === true)
      || subtasks !== (this.rpc.supportsCapability?.(CHAT_WORK_SUBTASKS_CAPABILITY) === true)) return null;
    const separated=splitPreviewWork(value,!!preview);
    const work=parseConversationWork(separated.work,current,Boolean(linkScope),commands,webSearch,text,subtasks);
    if(!work)return null;
    return {work,candidates:separated.candidates.filter(row=>preview?.formats.includes(row.candidate.format)
      && work.tools.some(tool=>tool.endSeq===row.endSeq&&tool.ref))};
  }
  async chatWorkFileReference(scope: string, report: RuntimeStageReport, historyIndex: number, text: string,
    work: ConversationWork, endSeq: number): Promise<string | null> {
    const linkScope = this.fileLinkScope();
    if (!linkScope || !this.chatWorkReply(scope, report, historyIndex, text) || work.attemptId !== report.attemptId
      || !work.tools.some(tool => tool.endSeq === endSeq && tool.ref)) return null;
    const value = await this.rpc.request("workspace.chat-work.reference", { attemptId: report.attemptId, kind: "tool", index: endSeq }).catch(() => null);
    return linkScope === this.fileLinkScope() && this.chatWorkReply(scope, report, historyIndex, text) ? chatWorkReferenceId(value) : null;
  }
  supportsPausedCloseout(): boolean { return this.rpc.supportsCapability?.(PAUSED_CLOSEOUT_CAPABILITY) === true; }
  supportsClaudeOutcome(): boolean {
    return !this.settingsOnly && !this.syntheticOnly && this.executionMode === "workspace"
      && this.rpc.supportsCapability?.(CLAUDE_OUTCOME_CAPABILITY) === true;
  }
  supportsRuntimeAdmissionReasons(): boolean {
    return !this.settingsOnly && !this.syntheticOnly && this.executionMode === "workspace"
      && this.rpc.supportsCapability?.(RUNTIME_ADMISSION_REASONS_CAPABILITY) === true;
  }
  supportsProviderOutcome(): boolean { return this.rpc.supportsCapability?.("workspace.provider-outcome.v1") === true; }
  supportsLiveTrace(): boolean { return this.rpc.supportsCapability?.(LIVE_TRACE_CAPABILITY) === true; }
  supportsReasoningSummary(): boolean {
    return !this.settingsOnly && this.supportsLiveTrace() && this.rpc.supportsCapability?.(REASONING_SUMMARY_CAPABILITY) === true;
  }
  private summaryAllowed(runId: string | null): boolean {
    return Boolean(this.summaryEnabled && runId && runId !== this.summarySuppressedRun && this.supportsReasoningSummary());
  }
  clearReasoningSummaryForView(): void {
    this.summarySuppressedRun = this.view.workspace?.conversation.runId ?? null;
    if (this.liveTraceFrame?.reasoningSummary) {
      const { reasoningSummary: _summary, ...trace } = this.liveTraceFrame;
      this.setLiveTrace(trace);
    }
  }
  async setReasoningSummary(enabled: boolean): Promise<boolean> {
    if (!this.supportsReasoningSummary()) return false;
    const sequence = ++this.summaryPreferenceEpoch;
    this.summaryEnabled = false;
    this.clearReasoningSummaryForView();
    try {
      const result = await this.rpc.request<unknown>("workspace.live-trace.reasoning-summary.set", { enabled });
      if (sequence !== this.summaryPreferenceEpoch || !this.supportsReasoningSummary() || !result || typeof result !== "object"
        || Object.keys(result).length !== 1 || !("enabled" in result) || result.enabled !== enabled) return false;
      this.summaryEnabled = enabled;
      return true;
    } catch { return false; }
  }
  getReasoningSummarySnapshot = () => {
    const workspace = this.view.workspace, frame = this.liveTraceFrame, owner = this.liveTraceOwner;
    return frame?.reasoningSummary && workspace && !this.view.loading && owner?.epoch === this.epoch
      && ["running", "draining"].includes(workspace.conversation.state) && owner.runId === frame.report.runId && this.summaryAllowed(owner.runId)
      && matchesLiveTrace(frame, { ...workspace.conversation, workspaceId: workspace.workspaceId,
        resourceGeneration: workspace.resourceGeneration, agentId: workspace.selectedAgentId }) ? frame.reasoningSummary : null;
  };
  getLiveTraceSnapshot = (): WorkspaceLiveTrace | null => {
    const workspace = this.view.workspace;
    const frame = this.liveTraceFrame;
    const owner = this.liveTraceOwner;
    return frame && workspace && !this.view.loading && owner?.epoch === this.epoch
      && owner.runId === frame.report.runId && ["running", "draining"].includes(workspace.conversation.state)
      && matchesLiveTrace(frame, { ...workspace.conversation, workspaceId: workspace.workspaceId,
        resourceGeneration: workspace.resourceGeneration, agentId: workspace.selectedAgentId }) ? frame : null;
  };
  subscribeLiveTrace = (listener: () => void) => {
    this.liveTraceListeners.add(listener);
    return () => { this.liveTraceListeners.delete(listener); };
  };
  private setLiveTrace(frame: WorkspaceLiveTrace | null): void {
    if (this.liveTraceFrame === frame) return;
    this.liveTraceFrame = frame;
    for (const listener of this.liveTraceListeners) listener();
  }
  private acceptLiveTrace(value: unknown): void {
    if (value === null) { this.clearLiveTrace(); return; }
    const workspace = this.view.workspace, owner = this.liveTraceOwner;
    if (!this.supportsLiveTrace() || !workspace || this.view.loading || !owner || owner.key !== this.key()
      || owner.epoch !== this.epoch || !owner.runId || !["running", "draining"].includes(workspace.conversation.state)) return;
    const allowPlan = !this.settingsOnly && this.rpc.supportsCapability?.(LIVE_TRACE_PLAN_CAPABILITY) === true;
    const allowWebSearch = !this.settingsOnly && !this.syntheticOnly && this.executionMode === "workspace" && this.rpc.supportsCapability?.(LIVE_WEB_SEARCH_CAPABILITY) === true;
    const allowSubtasks = !this.settingsOnly && !this.syntheticOnly && this.executionMode === "workspace" && this.rpc.supportsCapability?.(LIVE_SUBTASKS_CAPABILITY) === true;
    const frame = parseWorkspaceLiveTrace(value, this.summaryAllowed(owner.runId), allowPlan, allowWebSearch, allowSubtasks, this.supportsRuntimeReadScope());
    if (!frame || frame.report.runId !== owner.runId
      || !matchesLiveTrace(frame, { ...workspace.conversation, workspaceId: workspace.workspaceId,
        resourceGeneration: workspace.resourceGeneration, agentId: workspace.selectedAgentId })) return;
    const before = this.liveTraceFrame;
    if (before && before.report.attemptId !== frame.report.attemptId) {
      this.clearReasoningSummaryForView();
      return;
    }
    if (before && (before.report.state !== "running" || frame.elapsedMs < before.elapsedMs
      || (frame.report.events[frame.report.events.length - 1]?.seq ?? 0) < (before.report.events[before.report.events.length - 1]?.seq ?? 0))) return;
    this.setLiveTrace(frame);
  }
  private clearLiveTrace(): void { this.liveTraceOwner = undefined; this.setLiveTrace(null); }
  private recordLiveTraceRun(requestId: unknown, runId: string | null | undefined): void {
    const owner = this.liveTraceOwner;
    if (owner && owner.requestId === requestId && owner.epoch === this.epoch && owner.key === this.key() && runId) {
      owner.runId = runId;
    }
  }
  private clearPreview(): void { this.previewRequest = undefined; this.setPreview(null); }
  assistantPreview(value: unknown): void {
    if (value === null) { this.clearPreview(); return; }
    const frame = parseWorkspaceAssistantPreview(value), expected = this.previewRequest, workspace = this.view.workspace;
    if (!frame || !expected || expected.epoch !== this.epoch || expected.key !== this.key() || !workspace
      || frame.requestId !== expected.requestId || frame.workspaceId !== workspace.workspaceId || frame.resourceGeneration !== workspace.resourceGeneration
      || frame.agentId !== workspace.selectedAgentId || frame.sessionId !== workspace.conversation.sessionId
      || expected.runId && expected.runId !== frame.runId) return;
    const before = this.preview;
    if (before ? frame.attemptId !== before.attemptId || frame.nativeTurnId !== before.nativeTurnId || frame.itemId !== before.itemId
      || frame.seq !== before.seq + 1 || !frame.text.startsWith(before.text) : frame.seq !== 1) return;
    expected.runId = frame.runId;
    this.waitClock.preview(waitScope(workspace), expected.requestId, frame); this.notifyWait(); this.setPreview(frame);
  }
  async paintAssistantPreview(frame: WorkspaceAssistantPreview): Promise<void> {
    const current = this.preview, expected = this.previewRequest, timing = this.rpc.timingNow?.();
    if (!current || !expected || expected.painted || expected.epoch !== this.epoch || expected.key !== this.key() || !timing
      || current.attemptId !== frame.attemptId || current.itemId !== frame.itemId || current.seq < frame.seq) return;
    expected.painted = true;
    try { await this.rpc.request("workspace.session.paint", { workspaceId: frame.workspaceId, expectedGeneration: frame.resourceGeneration,
      agentId: frame.agentId, sessionId: frame.sessionId, runId: frame.runId, attemptId: frame.attemptId, timing }); } catch { /* Optional observation only. */ }
  }
  private readonly drafts = new Map<string, string>();
  private readonly freshTaskScopes = new Map<string, string>();
  private readonly localHistoryStarts = new Map<string, { sessionId: string; offset: number; boundary: string }>();
  private readonly runtimeChanges = new Set<string>();
  private readonly runtimeModelFailures = new Set<string>();
  private readonly runtimeModelRequests = new Map<string, number>();
  private runtimeModelRequest = 0;
  private lastAutomaticRuntimeScan = -Infinity;
  private readonly runtimeScans = new Map<string, Promise<void>>();
  /** Per-agent suppress of the Soft Dark resume card after clear / new chat / explicit dismiss. */
  private readonly dismissedRecovery = new Map<string, string>();
  private readonly pending = new Map<string, PendingMessage>();
  private readonly probingConnections = new Set<string>();
  private readonly nativeResets = new Map<string, { requestId: string; state: "sending" | "unknown" }>();
  private readonly questionPauses = new Set<string>();
  private readonly rateLimitPauses = new Set<string>();
  private readonly asyncAnswers = new Set<string>();
  private readonly approvalDecisions = new Set<string>();
  private readonly mcpReviewRecords = new Map<string, { workspaceId: string; generation: string; epoch: number }>();
  private epoch = 0;
  private replyStamp = 0;
  private replyChooseSerial = 0;
  private replyJumpSerial = 0;
  private replyFocusSerial = 0;
  private replyPrepareKey = "";
  // A background refresh retains intent, not the old excerpt. It may only be restored
  // after the exact scope/epoch and a fresh authoritative preview are confirmed.
  private replyRefreshIntent?: { viewEpoch:number; scope:ReplyScope; epoch:string; messageId:string; sourceRole:"user"|"assistant" };
  supportsReplyTo(): boolean {
    return !this.settingsOnly && !this.syntheticOnly && this.executionMode === "workspace"
      && this.rpc.supportsCapability?.(REPLY_TO_CAPABILITY) === true;
  }
  private replyContext(allowUnavailable = false): {key:string; scope:ReplyScope; epoch:string|null} | undefined {
    const w=this.view.workspace;
    if (!this.supportsReplyTo() || this.view.loading || !this.view.replyProjectionReady || !replyRuntimeAllowed(w)) return;
    const scope=replyScope(w), index=readReplyIndex(w?.conversation.replyIndex);
    if (!scope || !index || (!allowUnavailable && index.state!=="ready")) return;
    return {key:JSON.stringify([this.epoch,this.replyStamp,scope,index.epoch]),scope,epoch:index.epoch};
  }
  replyViewKey(): string { return this.replyContext()?.key ?? ""; }
  private replyIdle(): boolean {
    const w=this.view.workspace;
    return Boolean(w && !this.view.sending && !this.view.pendingUnknown && !this.view.runtimeChanging && !this.view.runtimeBlocked
      && !this.view.freshTask && !w.conversation.pendingQuestion && !w.conversation.recoveryQuestion
      && !(w.conversation.pendingInteractions?.length) && !["running","draining"].includes(w.conversation.state)
      && !this.pending.has(this.key()) && !this.nativeResets.has(this.key()) && !this.questionPauses.has(this.key()));
  }
  replyActionsAvailable(): boolean {
    return Boolean(this.view.workspace && this.replyContext() && this.replyIdle() && this.view.workspace.conversation.canSendReply===true);
  }
  replyAction(id:unknown): "ready"|"too_long"|null {
    const w=this.view.workspace;
    if (!w || !this.replyActionsAvailable()) return null;
    return replyRowAction(w.conversation.history,this.view.localHistoryStart,id);
  }
  private invalidateReplyView(retainIntent:boolean): void {
    const context=this.replyContext(), selection=this.view.replySelection;
    if (!retainIntent) this.replyRefreshIntent=undefined;
    else if (selection && context?.epoch && selection.scope===context.key)
      this.replyRefreshIntent={viewEpoch:this.epoch,scope:context.scope,epoch:context.epoch,
        messageId:selection.reference.messageId,sourceRole:selection.reference.sourceRole};
    const checking=retainIntent && !!this.replyRefreshIntent;
    const notice=retainIntent ? this.view.replyNotice ?? (!checking && (selection || this.view.replyChoosing)?"changed":null) : null;
    ++this.replyStamp; ++this.replyChooseSerial; ++this.replyJumpSerial;
    const workspace=this.view.workspace;
    // Drop the projection itself, not just its painted bar. Ordinary history is unchanged.
    const clean=workspace?withoutReplyProjection(workspace):null;
    this.update({...(clean!==workspace?{workspace:clean}:{}),
      replyProjectionReady:false,replySelection:null,replyChoosing:checking,replyNotice:notice});
  }
  private failReplyRefresh(stamp:number):void {
    if (stamp!==this.replyStamp || !this.replyRefreshIntent) return;
    this.replyRefreshIntent=undefined;
    this.update({replySelection:null,replyChoosing:false,replyNotice:"changed"});
  }
  private async restoreReplyAfterRefresh(stamp:number):Promise<void> {
    const intent=this.replyRefreshIntent;
    if (!intent || stamp!==this.replyStamp) return;
    const context=this.replyContext(), w=this.view.workspace;
    if (!context || !w || intent.viewEpoch!==this.epoch || context.epoch!==intent.epoch
      || JSON.stringify(context.scope)!==JSON.stringify(intent.scope)
      || this.replyAction(intent.messageId)!=="ready"
      || visibleReplyRow(w.conversation.history,this.view.localHistoryStart,intent.messageId)?.role!==intent.sourceRole) {
      this.failReplyRefresh(stamp); return;
    }
    const serial=++this.replyChooseSerial;
    try {
      const result=readReplyReference(await this.rpc.request<unknown>("workspace.session.replyPreview",
        {...context.scope,epoch:intent.epoch,messageId:intent.messageId}));
      if (this.replyRefreshIntent!==intent || serial!==this.replyChooseSerial || stamp!==this.replyStamp) return;
      const current=this.view.workspace;
      if (this.replyContext()?.key===context.key && result?.state==="available" && result.messageId===intent.messageId
        && result.sourceRole===intent.sourceRole && current
        && visibleReplyRow(current.conversation.history,this.view.localHistoryStart,intent.messageId)?.role===intent.sourceRole
        && this.replyAction(intent.messageId)==="ready") {
        this.replyRefreshIntent=undefined;
        this.update({replySelection:{scope:context.key,epoch:intent.epoch,reference:result},replyChoosing:false,replyNotice:null,replyFocusSerial:++this.replyFocusSerial});return;
      }
    } catch { /* An unconfirmed preview never restores old text. */ }
    if (this.replyRefreshIntent===intent && serial===this.replyChooseSerial) this.failReplyRefresh(stamp);
  }
  closeReplyView(): void { this.invalidateReplyView(false); }
  cancelReply(): void {
    ++this.replyChooseSerial; this.replyRefreshIntent=undefined;
    this.update({replySelection:null,replyChoosing:false,replyNotice:null});
  }
  async prepareReplyIndex(): Promise<void> {
    const context=this.replyContext(true);
    if (!context || context.epoch!==null || !this.replyIdle()) return;
    const key=JSON.stringify([this.epoch,context.scope.workspaceId,context.scope.expectedGeneration,context.scope.agentId,context.scope.sessionId]);
    if (this.replyPrepareKey===key) return;
    this.replyPrepareKey=key;
    try {
      const result=await this.rpc.request<unknown>("workspace.session.replyIndex.prepare",context.scope);
      if (this.replyContext(true)?.key!==context.key || !result || typeof result!=="object") return;
      const row=result as Record<string,unknown>;
      if (Object.keys(row).length===3 && row.state==="ready" && replyId(row.epoch)
        && Number.isSafeInteger(row.revision) && row.revision===context.scope.expectedConversationRevision) await this.refresh();
    } catch { /* This view gets one explicit prepare attempt. Ordinary chat still works. */ }
  }
  async chooseReply(id:string): Promise<boolean> {
    const context=this.replyContext();
    if (!context?.epoch || this.replyAction(id)!=="ready") return false;
    const source=visibleReplyRow(this.view.workspace!.conversation.history,this.view.localHistoryStart,id);
    if (!source || (source.role!=="user" && source.role!=="assistant")) return false;
    // Also retain the identity while the first preview is pending. A background
    // refresh can then revalidate it without mistaking the unfinished choice for a failure.
    this.replyRefreshIntent={viewEpoch:this.epoch,scope:context.scope,epoch:context.epoch,
      messageId:id,sourceRole:source.role};
    const serial=++this.replyChooseSerial;
    this.update({replySelection:null,replyChoosing:true,replyNotice:null});
    try {
      const result=readReplyReference(await this.rpc.request<unknown>("workspace.session.replyPreview",{...context.scope,epoch:context.epoch,messageId:id}));
      if (serial!==this.replyChooseSerial || this.replyContext()?.key!==context.key) return false;
      const w=this.view.workspace!, row=visibleReplyRow(w.conversation.history,this.view.localHistoryStart,id);
      if (result?.state==="available" && result.messageId===id && row?.role===result.sourceRole && this.replyAction(id)==="ready") {
        this.replyRefreshIntent=undefined;
        this.update({replySelection:{scope:context.key,epoch:context.epoch,reference:result},replyChoosing:false,replyNotice:null,replyFocusSerial:++this.replyFocusSerial});
        return true;
      }
    } catch { /* never project a raw error or unconfirmed preview */ }
    if (serial===this.replyChooseSerial && this.replyContext()?.key===context.key) {
      this.replyRefreshIntent=undefined;
      this.update({replySelection:null,replyChoosing:false,replyNotice:"unavailable"});
    }
    return false;
  }
  async verifyReplyJump(id:string): Promise<boolean> {
    const context=this.replyContext(), w=this.view.workspace;
    if (!context?.epoch || !w || !visibleReplyRow(w.conversation.history,this.view.localHistoryStart,id)) return false;
    const serial=++this.replyJumpSerial;
    try {
      const result=readReplyReference(await this.rpc.request<unknown>("workspace.session.replyPreview",{...context.scope,epoch:context.epoch,messageId:id}));
      const current=this.view.workspace;
      if (serial!==this.replyJumpSerial || this.replyContext()?.key!==context.key) return false;
      if (result?.state==="available" && result.messageId===id
        && current && visibleReplyRow(current.conversation.history,this.view.localHistoryStart,id)?.role===result.sourceRole) return true;
    } catch { /* Refresh authority rather than keeping the cached excerpt. */ }
    if (serial===this.replyJumpSerial && this.replyContext()?.key===context.key) void this.refresh();
    return false;
  }
  private replyRejected(pending:PendingMessage): Partial<WorkspaceDevView> {
    return pending.replySession && this.view.workspace?.conversation.sessionId===pending.replySession && this.epoch===pending.replyViewEpoch
      ? {replySelection:null,replyNotice:"stale",error:"",errorTechnicalDetail:""} : {};
  }

  private refreshEpoch: number | null = null;
  private refreshWait: Promise<void> | null = null;
  private refreshDirty = false;
  private overviewEpoch = -1;
  private overviewRoster = "";
  private overviewCache = new Map<string, WorkspaceDevSnapshot>();
  private overviewDirty = new Map<string, number>();
  private overviewPending: { epoch: number; promise: Promise<void> } | null = null;
  private readonly rpc: WorkspaceDevRpc;
  private readonly nonce: () => string;
  private readonly syntheticOnly: boolean;
  private readonly executionMode: string;
  private settingsFactory?: () => Promise<{ model: WorkspaceDevModel; close(): void }>;
  private readonly settingsOnly: boolean;
  constructor(rpc: WorkspaceDevRpc, nonce: () => string = () => crypto.randomUUID(), syntheticOnly = true, executionMode = syntheticOnly ? "synthetic" : "ark-real-key", settingsOnly = false, waitNow?: () => number) {
    this.waitClock = new LocalWaitClock(waitNow);
    this.rpc = rpc; this.nonce = nonce; this.syntheticOnly = syntheticOnly; this.executionMode = executionMode; this.settingsOnly = settingsOnly;
    if (!settingsOnly) {
      rpc.setAssistantPreviewListener?.(value => this.assistantPreview(value));
      rpc.setLiveTraceListener?.(value => this.acceptLiveTrace(value));
    }
  }
  getSnapshot = (): WorkspaceDevView => this.view;
  supportsRuntimePermissions(): boolean { return this.rpc.supportsCapability?.("workspace.runtime-permissions.v1") === true; }
  supportsNativeZeroConnection(): boolean {
    return !this.syntheticOnly && this.executionMode === "workspace"
      && this.rpc.supportsCapability?.(WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY) === true;
  }
  supportsRuntimeReadScope(): boolean {
    return !this.syntheticOnly && this.executionMode === "workspace"
      && this.rpc.supportsCapability?.(RUNTIME_READ_SCOPE_CAPABILITY) === true;
  }
  supportsRuntimeStages(): boolean { return this.rpc.supportsCapability?.("workspace.runtime-stage-events.v1") === true; }
  runtimeStageReports(): RuntimeStageReport[] {
    const workspace = this.view.workspace;
    if (!workspace || !this.supportsRuntimeStages()) return [];
    return parseRuntimeStageReports(workspace.conversation.runtimeStages, { workspaceId: workspace.workspaceId,
      resourceGeneration: workspace.resourceGeneration, agentId: workspace.selectedAgentId,
      sessionId: workspace.conversation.sessionId, history: workspace.conversation.history }, this.supportsRuntimeReadScope());
  }
  supportsConversationDiagnostics(): boolean {
    return this.rpc.supportsCapability?.(CONVERSATION_DIAGNOSTICS_CAPABILITY) === true;
  }
  /** The renderer supplies only an existing, current attempt identity. */
  private async requestRuntimeDiagnostic(method: "workspace.conversation-diagnostics.read" | "workspace.runtime.diagnostics.export",
    report: RuntimeStageReport, failure: "ws.trace.noSavedLog" | "ws.stages.exportFailed"): Promise<unknown> {
    const workspace = this.view.workspace, epoch = this.epoch;
    const containsReport = () => this.runtimeStageReports().some(row => sameRuntimeStageIdentity(row, report));
    if (this.view.loading || !workspace || !containsReport()) throw new WorkspaceViewError("ws.notice.scopeChanged");
    let value: unknown;
    try { value = await this.rpc.request(method, { workspaceId: workspace.workspaceId,
      expectedGeneration: workspace.resourceGeneration, agentId: workspace.selectedAgentId,
      sessionId: report.sessionId, runId: report.runId, attemptId: report.attemptId }); }
    catch { throw new WorkspaceViewError(failure); }
    const current = this.view.workspace;
    if (epoch !== this.epoch || this.view.loading || !current || current.workspaceId !== workspace.workspaceId
      || current.resourceGeneration !== workspace.resourceGeneration || current.selectedAgentId !== workspace.selectedAgentId
      || current.conversation.sessionId !== report.sessionId || !containsReport()) throw new WorkspaceViewError("ws.notice.scopeChanged");
    return value;
  }
  async readConversationDiagnostic(report: RuntimeStageReport): Promise<ConversationDiagnosticRecord | null> {
    if (!this.supportsConversationDiagnostics()) return null;
    const value = await this.requestRuntimeDiagnostic("workspace.conversation-diagnostics.read", report, "ws.trace.noSavedLog");
    return parseConversationDiagnostic(value, report, this.supportsRuntimeReadScope());
  }
  async exportRuntimeDiagnostic(report: RuntimeStageReport): Promise<RuntimeDiagnosticReceipt> {
    if (!this.supportsRuntimeStages()) throw new WorkspaceViewError("ws.stages.unsupported");
    const receipt = parseRuntimeDiagnosticReceipt(await this.requestRuntimeDiagnostic(
      "workspace.runtime.diagnostics.export", report, "ws.stages.exportFailed"));
    if (!receipt || this.supportsConversationDiagnostics()
      && (receipt.fileName !== `attempt-${report.attemptId}.json` || receipt.bytes > 32 * 1024)) throw new WorkspaceViewError("ws.stages.exportFailed");
    return receipt;
  }
  supportsLocalChannels(): boolean { return this.rpc.supportsCapability?.("workspace.local-channels.v1") === true; }
  supportsColleagueSchedules(): boolean { return this.rpc.supportsCapability?.("workspace.colleague-schedules.v1") === true; }
  get mediaScope(): string { const workspace = this.view.workspace; return workspace ? JSON.stringify([workspace.workspaceId, workspace.resourceGeneration]) : ""; }
  async registerMedia(path: string, expectedScope = this.mediaScope): Promise<WorkspaceMedia> {
    const workspace = this.view.workspace;
    if (!workspace || expectedScope !== this.mediaScope || !this.rpc.supportsCapability?.("workspace.media.v1")) throw new Error("Workspace media unavailable");
    const result = await this.rpc.request<WorkspaceMedia>("workspace.media.register", { workspaceId: workspace.workspaceId, expectedGeneration: workspace.resourceGeneration, path });
    if (this.view.workspace?.workspaceId !== workspace.workspaceId || this.view.workspace?.resourceGeneration !== workspace.resourceGeneration
      || !result || !/^[a-f0-9]{64}$/u.test(result.id) || !workspaceMediaMimeAllowed(result.mime) || !Number.isSafeInteger(result.bytes) || result.bytes < 1) throw new Error("Workspace media unavailable");
    return result;
  }
  async describeMedia(path: string, expectedScope = this.mediaScope): Promise<WorkspaceMediaDescription> {
    const workspace = this.view.workspace;
    if (!workspace || expectedScope !== this.mediaScope) throw new Error("Workspace media unavailable");
    if (!this.rpc.supportsCapability?.("workspace.media.states.v1")) return { state: "ready", media: await this.registerMedia(path, expectedScope) };
    const result = await this.rpc.request<WorkspaceMediaDescription>("workspace.media.describe", { workspaceId: workspace.workspaceId, expectedGeneration: workspace.resourceGeneration, path });
    if (expectedScope !== this.mediaScope || !result || !["ready", "outside", "missing", "failed"].includes(result.state)) throw new Error("Workspace media unavailable");
    if (result.state === "failed" && result.reason !== undefined && !["symlink", "path_spelling"].includes(result.reason)) throw new Error("Workspace media unavailable");
    if (result.state === "ready" && (!result.media || !/^[a-f0-9]{64}$/u.test(result.media.id) || !workspaceMediaMimeAllowed(result.media.mime) || !Number.isSafeInteger(result.media.bytes) || result.media.bytes < 1)) throw new Error("Workspace media unavailable");
    return result;
  }
  supportsConnectionModels(): boolean { return this.rpc.supportsCapability?.("workspace.connection-models.v1") === true; }
  supportsNativeSessions(): boolean { return this.rpc.supportsCapability?.("workspace.native-session.v1") === true; }
  /** Core peer collaboration: @mention widening, channel_peer_wake and channel_sync. */
  supportsLocalChannelPeers(): boolean { return this.rpc.supportsCapability?.("workspace.local-channels.peer.v1") === true; }
  supportsLocalChannelPass(): boolean { return this.rpc.supportsCapability?.("workspace.channel-pass.v1") === true; }
  supportsLocalChannelQueue(): boolean { return this.rpc.supportsCapability?.("workspace.channel-queue.v1") === true; }
  supportsLocalChannelAutonomy(): boolean { return this.rpc.supportsCapability?.("workspace.channel-autonomy.v1") === true; }
  async localChannelRequest<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const workspace = this.view.workspace;
    if (!workspace || workspace.workspaceId !== params.workspaceId || workspace.resourceGeneration !== params.expectedGeneration
      || (!method.startsWith("workspace.channels.") && method !== "workspace.approval.respond")) throw new WorkspaceViewError("ws.notice.scopeChanged");
    return this.rpc.request<T>(method, params);
  }
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  /** Read-only fallback after three seconds without a fresh active-chat snapshot.
   * Live pushes rearm it; view teardown/disconnect owns the returned cleanup. */
  watchStaleConversation(): () => void {
    let alive = true, seen = this.view.workspace;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      const workspace = this.view.workspace, epoch = this.epoch;
      if (!alive || this.settingsOnly || this.view.loading || !workspace || !["running", "draining"].includes(workspace.conversation.state)) return;
      timer = setTimeout(() => {
        if (!alive) return;
        if (epoch !== this.epoch || this.view.workspace !== workspace) { arm(); return; }
        // A live read already covers the scope; never dirty it just because a clock ticked.
        if (this.refreshEpoch === epoch) { arm(); return; }
        void this.refresh().finally(arm);
      }, 3000);
    };
    const unsubscribe = this.subscribe(() => {
      if (this.view.workspace !== seen || this.view.loading) { seen = this.view.workspace; arm(); }
    });
    const unsubscribePreview = this.subscribeAssistantPreview(arm);
    arm();
    return () => { alive = false; clearTimeout(timer); unsubscribe(); unsubscribePreview(); };
  }
  setSettingsFactory(factory: () => Promise<{ model: WorkspaceDevModel; close(): void }>) { this.settingsFactory = factory; }
  openSettingsSession() { if (!this.settingsFactory) return Promise.reject(new WorkspaceViewError("ws.notice.settingsNotReady")); return this.settingsFactory(); }
  private update(next: Partial<WorkspaceDevView>): void {
    if (Object.prototype.hasOwnProperty.call(next, "error") && !Object.prototype.hasOwnProperty.call(next, "errorTechnicalDetail")) next.errorTechnicalDetail = "";
    this.view = { ...this.view, ...next };
    // Scoped pending records own the dispatch latch, including when returning to an earlier view.
    const key = this.key();
    this.view.runtimeChanging = this.runtimeChanges.has(key);
    const workspace = this.view.workspace, agent = workspace?.agents.find(row => row.agentId === workspace.selectedAgentId);
    const runtime = agent?.runtime;
    this.view.runtimeBlocked = Boolean(runtime && (runtime.available === false
      || workspace?.runtimeOptions && !workspace.runtimeOptions.some(row => row.id === runtime.id && row.available)
      || this.runtimeModelFailures.has(this.runtimeBindingKey())));
    if (this.questionPauses.has(key) || this.pending.get(key)?.state === "sending") this.view.sending = true;
    const nativeReset = this.nativeResets.get(key);
    if (nativeReset) { this.view.sending = nativeReset.state === "sending"; this.view.pendingUnknown = nativeReset.state === "unknown"; }
    if (workspace) this.waitClock.observe(waitScope(workspace), workspace.conversation, this.runtimeStageReports(), workspace.conversation.messageTimings ?? [], workspace.approvals.map(row => row.id));
    this.notifyWait();
    for (const listener of this.listeners) listener();
  }
  private key(snapshot = this.view.workspace): string { return snapshot ? JSON.stringify([snapshot.workspaceId, snapshot.resourceGeneration, snapshot.selectedAgentId]) : ""; }
  private runtimeBindingKey(): string {
    const workspace = this.view.workspace, agent = workspace?.agents.find(row => row.agentId === workspace.selectedAgentId);
    return agent?.runtime ? JSON.stringify([this.key(), agent.runtime.id, agent.configRevision, agent.agentEpoch]) : "";
  }
  private valid(snapshot: WorkspaceDevSnapshot, workspaceId: string, agentId?: string): void {
    if (snapshot?.syntheticOnly !== this.syntheticOnly || (!this.syntheticOnly && snapshot.executionMode !== this.executionMode) || snapshot.workspaceId !== workspaceId || !snapshot.resourceGeneration
      || (agentId && snapshot.selectedAgentId !== agentId) || !Array.isArray(snapshot.agents)
      || !Array.isArray(snapshot.conversation?.history)) throw new WorkspaceViewError("ws.notice.invalidView");
    if (snapshot.conversation.contextCompactions !== undefined) {
      const rows = parseContextCompactions(snapshot.conversation.contextCompactions, { agentId: snapshot.selectedAgentId,
        sessionId: snapshot.conversation.sessionId, historyLength: snapshot.conversation.history.length });
      if (!rows) throw new WorkspaceViewError("ws.notice.invalidView");
      snapshot.conversation.contextCompactions = rows;
    }
    if (snapshot.conversation.messageTimings !== undefined) {
      if (!Array.isArray(snapshot.conversation.messageTimings) || snapshot.conversation.messageTimings.length > 16) throw new WorkspaceViewError("ws.notice.invalidView");
      snapshot.conversation.messageTimings = snapshot.conversation.messageTimings.map(value => {
        const report = parseMessageTimingReport(value);
        if (!report || report.workspaceId !== snapshot.workspaceId || report.resourceGeneration !== snapshot.resourceGeneration
          || report.agentId !== snapshot.selectedAgentId || report.sessionId !== snapshot.conversation.sessionId) throw new WorkspaceViewError("ws.notice.invalidView");
        return report;
      });
    }
  }
  private withRuntimeReadScope<T extends { permissionTier?: RuntimePermissionTier; readScope?: RuntimeReadScope }>(row: T): T {
    if (!row || !Object.hasOwn(row, "readScope") || (this.supportsRuntimeReadScope() && row.permissionTier === "full-protected"
      && parseRuntimeReadScope(row.readScope))) return row;
    const { readScope: _readScope, ...remaining } = row;
    return remaining as T;
  }
  private apply(snapshot: WorkspaceDevSnapshot, replyReady = true): void {
    if (this.view.workspace && this.view.workspace.resourceGeneration !== snapshot.resourceGeneration) {
      const hadIntent=!!(this.replyRefreshIntent || this.view.replySelection || this.view.replyChoosing);
      this.epoch++; this.clearPreview(); this.clearLiveTrace(); this.invalidateReplyView(false);
      if (hadIntent) this.update({replyNotice:"changed"});
    }
    if (this.preview && (snapshot.conversation.sessionId !== this.preview.sessionId
      || snapshot.conversation.runId === this.preview.runId && (!(["running", "draining"].includes(snapshot.conversation.state))
        || snapshot.conversation.history.slice(this.preview.historyStart).some(message => message.role === "assistant" && message.text)))) this.clearPreview();
    if (this.view.workspace && this.view.workspace.conversation.sessionId !== snapshot.conversation.sessionId) {
      const hadIntent=!!(this.replyRefreshIntent || this.view.replySelection || this.view.replyChoosing || this.view.replyNotice==="changed");
      this.invalidateReplyView(false);
      if (hadIntent) this.update({replyNotice:"changed"});
    }
    const { liveTrace, ...conversation } = this.withRuntimeReadScope(snapshot.conversation);
    replyReady = replyReady && this.supportsReplyTo() && replyRuntimeAllowed(snapshot);
    snapshot = { ...snapshot, agents: snapshot.agents.map(agent => this.withRuntimeReadScope(agent)), conversation };
    if (!replyReady) snapshot=withoutReplyProjection(snapshot);
    if (this.liveTraceFrame && (conversation.runId !== this.liveTraceFrame.report.runId || conversation.sessionId !== this.liveTraceFrame.report.sessionId
      || !["running", "draining"].includes(conversation.state))) this.setLiveTrace(null);
    const key = this.key(snapshot), pending = this.pending.get(key);
    const identity = workspaceRecoveryIdentity(snapshot.conversation);
    const reset = this.nativeResets.get(key), resetVerified = Boolean(reset && snapshot.conversation.nativeSession?.lastResetRequestId === reset.requestId);
    if (resetVerified) { this.nativeResets.delete(key); if (identity) this.dismissedRecovery.set(key, identity); }
    // A newer run replaces a prior dismiss; keep suppress only while the identity still matches.
    const dismissed = identity && this.dismissedRecovery.get(key) === identity ? identity : null;
    if (identity && this.dismissedRecovery.get(key) && this.dismissedRecovery.get(key) !== identity) this.dismissedRecovery.delete(key);
    const localStart = this.localHistoryStarts.get(key);
    this.update({ workspace: snapshot, workspaceId: snapshot.workspaceId, agentId: snapshot.selectedAgentId, roster: snapshot.agents, replyProjectionReady: replyReady,
      localHistoryStart: localStart && localStart.sessionId === snapshot.conversation.sessionId
        && (localStart.offset === 0 || replyHistoryBoundary(snapshot.conversation.history[localStart.offset - 1]) === localStart.boundary)
        ? localStart.offset : 0,
      draft: this.drafts.get(key) ?? "", pendingUnknown: pending?.state === "unknown", sending: pending?.state === "sending", loading: false, error: "",
      dismissedRecoveryIdentity: dismissed,
      freshTask: this.supportsChatRecovery() && this.freshTaskScopes.get(key) === snapshot.conversation.sessionId,
      syncNotice: snapshot.inheritance?.state === "pending" ? "ws.notice.inheritancePending"
        : snapshot.inheritance?.state === "rolled_back" ? "ws.notice.inheritanceRolledBack"
        : resetVerified ? "ws.native.newReady" : reset?.state === "unknown" ? "ws.native.resetUnknown" : "" });
    if (liveTrace !== undefined) this.acceptLiveTrace(liveTrace);
  }
  async loadDirectory(): Promise<void> {
    const epoch = this.epoch; const directory = await this.rpc.request<WorkspaceDevDirectory>("workspace.list", {});
    if (directory.syntheticOnly !== this.syntheticOnly || (!this.syntheticOnly && directory.executionMode !== this.executionMode)) throw new WorkspaceViewError("ws.notice.modeMismatch");
    if (epoch === this.epoch) this.update({ directory });
  }
  async selectWorkspace(workspaceId: string): Promise<void> {
    const epoch = ++this.epoch; this.clearPreview(); this.clearLiveTrace(); this.invalidateReplyView(false);
    this.update({ workspaceId, agentId: null, roster: [], workspace: null, draft: "", loading: true, sending: false, pendingUnknown: false, error: "", syncNotice: "" });
    try {
      const directory = await this.rpc.request<WorkspaceDevDirectory>("workspace.list", {});
      if (epoch !== this.epoch) return;
      if (directory.syntheticOnly !== this.syntheticOnly || (!this.syntheticOnly && directory.executionMode !== this.executionMode)) throw new WorkspaceViewError("ws.notice.modeMismatch");
      if (!directory.workspaces.some(row => row.workspaceId === workspaceId && row.active)) throw new WorkspaceViewError("ws.notice.workspaceUnavailable");
      this.update({ directory });
      const snapshot = await this.rpc.request<WorkspaceDevSnapshot>(this.settingsOnly ? "workspace.settings.select" : "workspace.select", { workspaceId, expectedRevision: directory.revision });
      if (epoch !== this.epoch) return; this.valid(snapshot, workspaceId); this.apply(snapshot);
    } catch (error) { if (epoch === this.epoch) this.update({ loading: false, ...workspaceErrorState(error) }); }
  }
  async selectAgent(agentId: string): Promise<void> {
    const workspace = this.view.workspace; if (!workspace || !workspace.agents.some(agent => agent.agentId === agentId)) return;
    const epoch = ++this.epoch; this.clearPreview(); this.clearLiveTrace(); this.invalidateReplyView(false);
    this.update({ agentId, workspace: null, draft: "", loading: true, sending: false, pendingUnknown: false, error: "", syncNotice: "" });
    try {
      const snapshot = await this.rpc.request<WorkspaceDevSnapshot>("workspace.agent.select", { workspaceId: workspace.workspaceId,
        expectedGeneration: workspace.resourceGeneration, agentId });
      if (epoch !== this.epoch) return; this.valid(snapshot, workspace.workspaceId, agentId); this.apply(snapshot);
    } catch (error) { if (epoch === this.epoch) this.update({ loading: false, ...workspaceErrorState(error) }); }
  }
  async refresh(): Promise<void> {
    const { workspaceId, agentId } = this.view; if (!workspaceId || !agentId) return;
    const epoch = this.epoch;
    this.invalidateReplyView(true);
    const replyStamp = this.replyStamp;
    if (this.refreshEpoch === epoch) { this.refreshDirty = true; await this.refreshWait; return; }
    this.refreshEpoch = epoch;
    let refreshed!: () => void;
    this.refreshWait = new Promise<void>(resolve => { refreshed = resolve; });
    try {
      const snapshot = await this.rpc.request<WorkspaceDevSnapshot>("workspace.snapshot", { workspaceId, agentId });
      if (epoch !== this.epoch) return; this.valid(snapshot, workspaceId, agentId);
      const replyReady=replyStamp===this.replyStamp && !this.refreshDirty;
      this.apply(snapshot,replyReady);
      if (replyReady) await this.restoreReplyAfterRefresh(replyStamp);
    } catch (error) { if (epoch === this.epoch) {
      this.failReplyRefresh(replyStamp);
      this.update(error instanceof WorkspaceRpcWaitError ? { syncNotice: "ws.notice.syncing" } : { ...workspaceErrorState(error) });
    } }
    finally {
      refreshed();
      if (this.refreshEpoch === epoch) {
        this.refreshEpoch = null; this.refreshWait = null; const again = this.refreshDirty; this.refreshDirty = false;
        if (again && epoch === this.epoch) queueMicrotask(() => { void this.refresh(); });
      }
    }
  }
  setDraft(draft: string): void { const key = this.key(); if (this.runtimeChanges.has(key)) return; if (key) this.drafts.set(key, draft); this.update({ draft }); }
  async createWorkspace(label: string): Promise<void> {
    if (!label.trim() || this.view.loading) return; const epoch = this.epoch; this.update({ loading: true, error: "" });
    try {
      const directory = await this.rpc.request<WorkspaceDevDirectory>("workspace.list", {});
      if (epoch !== this.epoch) return;
      const workspace = await this.rpc.request<WorkspaceDevSnapshot>("workspace.create", { label: label.trim(), expectedRevision: directory.revision });
      if (epoch !== this.epoch) return; this.update({ loading: false }); await this.selectWorkspace(workspace.workspaceId);
    } catch (error) { if (epoch === this.epoch) this.update({ loading: false, ...workspaceErrorState(error) }); }
  }
  async addSynthetic(): Promise<void> {
    return this.addConnection("workspace.connection.synthetic");
  }
  async addApprovedConnection(): Promise<void> {
    return this.addConnection("workspace.connection.approved");
  }
  async configureConnection(input: WorkspaceConnectionInput): Promise<boolean> {
    return Boolean(await this.saveConnection(input));
  }
  private async saveConnection(input: WorkspaceConnectionInput | Record<string, unknown>, connectionId?: string, forProbe = false):
    Promise<{ probeScope: ConnectionProbeScope | null } | null> {
    const workspace = this.view.workspace;
    if (!workspace || (!connectionId && this.executionMode !== "workspace")) return null;
    const epoch = this.epoch;
    try {
      const receipt = await this.workspaceRequest<{ configured?: boolean; edited?: boolean; connectionId?: string } | null>(
        connectionId ? "workspace.connection.edit" : "workspace.connection.add",
        { expectedRevision: workspace.connections.revision, input, ...(connectionId ? { connectionId } : {}) },
      );
      if (forProbe && (connectionId ? receipt?.edited !== true : receipt?.configured !== true)) return null;
      // A refresh begun before the ACK may still carry the old catalog.
      if (forProbe && this.refreshEpoch === epoch) await this.refreshWait;
      if (epoch === this.epoch) await this.refresh();
      if (!forProbe || epoch !== this.epoch || this.view.error) return { probeScope: null };
      const savedId = connectionId ?? receipt?.connectionId;
      if (typeof savedId !== "string" || !savedId) return { probeScope: null };
      const scope = connectionProbeScope(this.view.workspace, savedId);
      const savedRow = this.view.workspace?.connections.connections.find(row => row.id === savedId);
      if (!scope || !savedRow || savedRow.provider !== input.provider || savedRow.baseURL !== input.baseURL
        || savedRow.label !== input.label || savedRow.defaultModel !== input.defaultModel) return { probeScope: null };
      const previous = workspace.connections.connections.find(row => row.id === savedId);
      const expectedRowRevision = connectionId ? (previous?.revision ?? 0) + 1 : 1;
      const replacingKey = typeof input.apiKey === "string" && input.apiKey.trim() !== "";
      // A credential rotation can also write cleanup metadata, so the catalog may advance twice.
      const fresh = scope.revision > workspace.connections.revision && scope.connectionRevision === expectedRowRevision
        && (connectionId ? previous?.revision !== undefined && (!replacingKey || previous.credentialGeneration !== scope.credentialGeneration) : !previous);
      // G8 keeps the row revision and credential generation on metadata-only edits.
      const metadataOnly = connectionId && previous && (input.apiKey === "" || input.apiKey === undefined)
        && scope.revision === workspace.connections.revision + 1
        && scope.connectionRevision === previous.revision && scope.credentialGeneration === previous.credentialGeneration
        && savedRow.provider === previous.provider && savedRow.baseURL === previous.baseURL;
      return { probeScope: fresh || metadataOnly ? scope : null };
    } catch {
      if (epoch === this.epoch) this.update({ error: connectionId ? "ws.connections.editUnknown" : "ws.connections.saveUnknown" });
      return null;
    }
  }
  async saveConnectionForProbe(input: WorkspaceConnectionInput, connectionId?: string): Promise<{ probeScope: ConnectionProbeScope | null } | null> {
    if (!this.supportsConnectionProbe() || this.view.loading) return null;
    return this.saveConnection(input, connectionId, true);
  }
  async workspaceRequest<T>(method: string, extra: Record<string, unknown> = {}): Promise<T> {
    const workspace = this.view.workspace, epoch = this.epoch;
    if (!workspace) throw new WorkspaceViewError("ws.notice.selectWorkspace");
    const value = await this.rpc.request<T>(method, { ...extra, workspaceId: workspace.workspaceId, expectedGeneration: workspace.resourceGeneration });
    if (epoch !== this.epoch) throw new WorkspaceViewError("ws.notice.scopeChanged");
    return value;
  }
  folderGrantScope(agentId: string): FolderGrantScope | null {
    const workspace = this.view.workspace;
    if (this.view.loading || this.rpc.supportsCapability?.(FOLDER_GRANTS_CAPABILITY) !== true || workspace?.selectedAgentId !== agentId) return null;
    const agent = workspace.agents.find(row => row.agentId === agentId);
    if (agent?.kind !== "colleague" || !agent.agentEpoch) return null;
    return { viewEpoch: this.epoch, workspaceId: workspace.workspaceId, resourceGeneration: workspace.resourceGeneration, agentId, agentEpoch: agent.agentEpoch };
  }

  async folderGrants(scope: FolderGrantScope, change?: FolderGrantChange): Promise<FolderGrantView> {
    const current = this.folderGrantScope(scope.agentId);
    const agent = this.view.workspace?.agents.find(row => row.agentId === scope.agentId);
    if (!current || current.workspaceId !== scope.workspaceId || current.resourceGeneration !== scope.resourceGeneration
      || current.agentEpoch !== scope.agentEpoch || current.viewEpoch !== scope.viewEpoch
      || (change?.kind === "register" && (agent?.state !== "active" || agent.runtime.id !== "pi" || !validFolderPath(change.path)))) {
      throw new WorkspaceViewError("ws.notice.scopeChanged");
    }
    const args = { agentId: scope.agentId, agentEpoch: scope.agentEpoch };
    const method = change?.kind ?? "list";
    const params = change ? { ...args, expectedRevision: change.revision, confirmed: true,
      ...(change.kind === "register" ? { path: change.path } : { grantId: change.grantId }) } : args;
    const result = await this.workspaceRequest<unknown>(`workspace.folder-grants.${method}`, params);
    if (change?.kind === "remove") this.invalidateChatWork(scope.workspaceId, scope.agentId);
    if (this.folderGrantScope(scope.agentId)?.agentEpoch !== scope.agentEpoch) throw new WorkspaceViewError("ws.notice.scopeChanged");
    return folderGrantView(result);
  }

  folderAccessScope(): FolderAccessScope | null {
    const workspace = this.view.workspace;
    if (!workspace || this.view.loading || this.settingsOnly || this.rpc.supportsCapability?.(FOLDER_ACCESS_CAPABILITY) !== true) return null;
    const { conversation } = workspace;
    const agent = workspace.agents.find(row => row.agentId === workspace.selectedAgentId);
    if (!conversation.runId || !["running", "awaiting_user"].includes(conversation.state)
      || agent?.kind !== "colleague" || agent.state !== "active" || agent.runtime.id !== "pi") return null;
    const request = parseFolderAccessRequest(conversation.folderAccessRequest);
    return request ? { viewEpoch: this.epoch, workspaceId: workspace.workspaceId, resourceGeneration: workspace.resourceGeneration,
      agentId: workspace.selectedAgentId, sessionId: conversation.sessionId, runId: conversation.runId, request } : null;
  }

  async respondFolderAccess(scope: FolderAccessScope, decision: FolderDecision, path?: string): Promise<FolderDecisionResult> {
    const current = this.folderAccessScope();
    if (!current || current.viewEpoch !== scope.viewEpoch || current.workspaceId !== scope.workspaceId
      || current.resourceGeneration !== scope.resourceGeneration || current.agentId !== scope.agentId
      || current.sessionId !== scope.sessionId || current.runId !== scope.runId || current.request.id !== scope.request.id
      || current.request.path !== scope.request.path || !FOLDER_DECISIONS.includes(decision)
      || (decision === "change_folder" ? !validFolderPath(path) : path !== undefined)) {
      throw new WorkspaceViewError("ws.notice.scopeChanged");
    }
    const result = await this.workspaceRequest<unknown>("workspace.folder-access.respond", { agentId: scope.agentId,
      runId: scope.runId, requestId: scope.request.id, decision, ...(decision === "change_folder" ? { path } : {}) });
    return folderDecisionResult(result);
  }

  async readOverview(snapshot: WorkspaceDevSnapshot, { reuseUnchanged = false } = {}): Promise<{ snapshots: WorkspaceDevSnapshot[]; incomplete: boolean }> {
    if (snapshot !== this.view.workspace) throw new Error("Overview view changed");
    const epoch = this.epoch;
    const roster = JSON.stringify(snapshot.agents.map(agent => agent.agentId));
    if (this.overviewEpoch !== epoch || this.overviewRoster !== roster) {
      this.overviewEpoch = epoch; this.overviewRoster = roster;
      this.overviewCache.clear(); this.overviewDirty.clear(); this.overviewPending = null;
    }
    if (!reuseUnchanged) this.invalidateOverview();
    this.overviewCache.set(snapshot.selectedAgentId, withoutReplyProjection(snapshot));
    if (this.overviewPending?.epoch === epoch) {
      await this.overviewPending.promise;
      if (epoch !== this.epoch || !this.view.workspace) throw new Error("Overview view changed");
      return this.readOverview(this.view.workspace, { reuseUnchanged: true });
    }
    const agents = snapshot.agents.filter(agent => agent.agentId !== snapshot.selectedAgentId
      && (!this.overviewCache.has(agent.agentId) || this.overviewDirty.has(agent.agentId)));
    const pending = { epoch, promise: Promise.resolve() };
    this.overviewPending = pending;
    pending.promise = (async () => {
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(4, agents.length) }, async () => {
        while (cursor < agents.length && epoch === this.epoch && this.overviewRoster === roster) {
          const agent = agents[cursor++], revision = this.overviewDirty.get(agent.agentId);
          try {
            const value = await this.rpc.request<WorkspaceDevSnapshot>("workspace.snapshot", { workspaceId: snapshot.workspaceId, agentId: agent.agentId });
            this.valid(value, snapshot.workspaceId, agent.agentId);
            if (epoch !== this.epoch || this.overviewRoster !== roster) continue;
            if (value.resourceGeneration !== snapshot.resourceGeneration) throw new Error("Overview generation changed");
            this.overviewCache.set(agent.agentId, withoutReplyProjection(value));
            if (revision === this.overviewDirty.get(agent.agentId)) this.overviewDirty.delete(agent.agentId);
          } catch {
            if (epoch === this.epoch && this.overviewRoster === roster) this.overviewCache.delete(agent.agentId);
          }
        }
      }));
    })();
    try { await pending.promise; }
    finally { if (this.overviewPending === pending) this.overviewPending = null; }
    if (epoch !== this.epoch || this.view.workspace?.resourceGeneration !== snapshot.resourceGeneration) throw new Error("Overview view changed");
    const current = this.view.workspace;
    return { snapshots: [withoutReplyProjection(current), ...current.agents.flatMap(agent => agent.agentId === current.selectedAgentId ? [] : this.overviewCache.get(agent.agentId) ?? [])],
      incomplete: current.agents.some(agent => agent.agentId !== current.selectedAgentId && (!this.overviewCache.has(agent.agentId) || this.overviewDirty.has(agent.agentId))) };
  }
  workspaceChanged(workspaceId: string, agentId?: string): void {
    if (workspaceId !== this.view.workspaceId) return;
    // Core reports grant changes through this same notification for every connected Desk.
    this.invalidateChatWork(workspaceId, agentId);
    if (agentId) this.overviewDirty.set(agentId, (this.overviewDirty.get(agentId) ?? 0) + 1);
    else this.invalidateOverview();
    void this.refresh();
  }
  invalidateOverview(): void {
    for (const agent of this.view.workspace?.agents ?? []) this.overviewDirty.set(agent.agentId, (this.overviewDirty.get(agent.agentId) ?? 0) + 1);
  }
  async editConnection(connectionId: string, input: Record<string, unknown>): Promise<boolean> {
    return Boolean(await this.saveConnection(input, connectionId));
  }
  async changeConnection(connectionId: string, remove = false, expected = this.view.workspace): Promise<void> {
    const current = this.view.workspace;
    if (!expected || !current || this.view.loading || this.key(expected) !== this.key(current)
      || expected.connections.revision !== current.connections.revision)
      throw new WorkspaceViewError("ws.notice.scopeChanged");
    await this.workspaceRequest(remove ? "workspace.connection.delete" : "workspace.connection.select", {
      connectionId, expectedRevision: expected.connections.revision, ...(remove ? { approved: true } : {}) });
    await this.refresh();
  }
  supportsConnectionResponses(): boolean { return this.rpc.supportsCapability?.("workspace.connection-responses.v1") === true; }
  supportsConnectionProbe(): boolean { return this.rpc.supportsCapability?.(CONNECTION_PROBE_CAPABILITY) === true; }
  async probeConnection(scope: ConnectionProbeScope): Promise<ConnectionProbeResult> {
    const { view } = this;
    const probeKey = connectionProbeKey(scope);
    const isCurrent = () => {
      const current = connectionProbeScope(this.view.workspace, scope.connectionId);
      return current !== null && connectionProbeKey(current) === probeKey;
    };
    const runningKey = JSON.stringify([scope.workspaceId, scope.connectionId]);
    if (!this.supportsConnectionProbe() || view.loading || !isCurrent() || this.probingConnections.has(runningKey))
      throw new WorkspaceViewError("ws.notice.invalidView");
    this.probingConnections.add(runningKey);
    try {
      const value = await this.workspaceRequest<unknown>("workspace.connection.probe", {
        connectionId: scope.connectionId, expectedRevision: scope.revision, expectedConnectionRevision: scope.connectionRevision,
        expectedCredentialGeneration: scope.credentialGeneration, approved: true,
      });
      if (!this.supportsConnectionProbe() || this.view.loading || !isCurrent())
        throw new WorkspaceViewError("ws.notice.scopeChanged");
      const receipt = readConnectionProbe(value, scope);
      if (!receipt) throw new WorkspaceViewError("ws.notice.invalidView");
      return receipt;
    } finally {
      this.probingConnections.delete(runningKey);
    }
  }
  async listConnectionModels(agentId: string, connectionId: string): Promise<WorkspaceConnectionModels> {
    if (!this.supportsConnectionModels()) throw new WorkspaceViewError("ws.connectionModels.upgrade");
    const result = await this.workspaceRequest<WorkspaceConnectionModels>("workspace.connection.listModels", { agentId, connectionId });
    if (result.connectionId !== connectionId || !["live", "documented"].includes(result.source)
      || !Number.isSafeInteger(result.revision) || !Array.isArray(result.models)
      || result.models.some(row => typeof row.id !== "string" || typeof row.label !== "string"
        || row.supportedReasoningEfforts !== undefined && (!Array.isArray(row.supportedReasoningEfforts)
          || row.supportedReasoningEfforts.some(level => typeof level !== "string")))) throw new WorkspaceViewError("ws.notice.invalidView");
    return result;
  }
  async selectConnectionModel(connectionId: string, modelId: string, expectedRevision: number, effort: string | null): Promise<void> {
    await this.workspaceRequest("workspace.connection.select", { connectionId, modelId, effort, expectedRevision });
    await this.refresh();
  }
  async legacyConnections(): Promise<LegacyConnectionPreview[]> { return this.workspaceRequest("workspace.connection.legacy"); }
  async importConnection(sourceId: string): Promise<void> {
    await this.workspaceRequest("workspace.connection.import", { sourceId, approved: true, expectedRevision: this.view.workspace!.connections.revision }); await this.refresh();
  }
  private assertRuntimeProxyScope(workspaceId: string, generation: string): void {
    const workspace = this.view.workspace;
    if (workspace?.workspaceId !== workspaceId || workspace.resourceGeneration !== generation) throw new WorkspaceViewError("ws.notice.scopeChanged");
  }
  supportsExtensionManager(): boolean { return this.rpc.supportsCapability?.("workspace.extensions.manager.v1") === true; }
  supportsExtensions(): boolean { return this.rpc.supportsCapability?.("workspace.extensions.v1") === true; }
  private assertExtensionScope(workspaceId: string, generation: string, agent?: { agentId: string; agentEpoch: number }): void {
    this.assertRuntimeProxyScope(workspaceId, generation);
    if (!this.supportsExtensions()) throw new WorkspaceViewError("ws.extensions.unavailable");
    if (agent && !this.view.workspace?.agents.some(row => row.agentId === agent.agentId && row.agentEpoch === agent.agentEpoch && row.state === "active")) throw new WorkspaceViewError("ws.notice.scopeChanged");
  }
  async extensions(workspaceId: string, generation: string, agent?: { agentId: string; agentEpoch: number }): Promise<WorkspaceExtensionsView> {
    this.assertExtensionScope(workspaceId, generation, agent);
    const value = await this.workspaceRequest<unknown>(agent ? "workspace.agents.extensions.list" : "workspace.extensions.list", agent ?? {});
    this.assertExtensionScope(workspaceId, generation, agent); return extensionView(value, workspaceId, generation, agent);
  }
  async proposeExtensions(change: ExtensionChange, expectedRevision: number, workspaceId: string, generation: string): Promise<ExtensionProposal> {
    this.assertExtensionScope(workspaceId, generation, change.target === "agent" ? change : undefined);
    const value = await this.workspaceRequest<ExtensionProposal>("workspace.extensions.propose", { change, expectedRevision });
    this.assertExtensionScope(workspaceId, generation, change.target === "agent" ? change : undefined);
    if (value.workspaceId !== workspaceId || value.resourceGeneration !== generation || value.revision !== expectedRevision
      || !/^[a-f0-9-]{36}$/u.test(value.proposalId) || JSON.stringify(value.change) !== JSON.stringify({ ...change, allowedTools: [...change.allowedTools].sort() })) throw new WorkspaceViewError("ws.extensions.saveUnknown");
    return value;
  }
  async approveExtensions(proposal: ExtensionProposal, approved: boolean): Promise<WorkspaceExtensionsView> {
    const { workspaceId, resourceGeneration: generation, change } = proposal;
    this.assertExtensionScope(workspaceId, generation, change.target === "agent" ? change : undefined);
    const value = await this.workspaceRequest<unknown>("workspace.extensions.approve", { proposalId: proposal.proposalId, approved, expectedRevision: proposal.revision });
    this.assertExtensionScope(workspaceId, generation, change.target === "agent" ? change : undefined);
    return extensionView(value, workspaceId, generation, change.target === "agent" ? change : undefined);
  }
  supportsMcpOwnerReview(): boolean { return this.rpc.supportsCapability?.("workspace.extensions.owner-review.v1") === true; }
  private assertMcpReviewScope(workspaceId: string, generation: string, recordId?: string): void {
    this.assertExtensionScope(workspaceId, generation);
    const workspace = this.view.workspace!, agent = workspace.agents.find(row => row.agentId === workspace.selectedAgentId);
    if (!this.supportsMcpOwnerReview() || !agent || agent.kind !== "main" || agent.state !== "active") throw new WorkspaceViewError("ws.mcpReview.owner_required");
    if (recordId) {
      const record = this.mcpReviewRecords.get(recordId);
      if (!record || record.workspaceId !== workspaceId || record.generation !== generation || record.epoch !== this.epoch) throw new WorkspaceViewError("ws.notice.scopeChanged");
    }
  }
  async mcpReviews(workspaceId: string, generation: string): Promise<McpReviewList> {
    this.assertMcpReviewScope(workspaceId, generation);
    const value = mcpReviewList(await this.workspaceRequest("workspace.extensions.review.list"), workspaceId, generation);
    this.assertMcpReviewScope(workspaceId, generation); this.mcpReviewRecords.clear();
    for (const source of value.sources) if (source.recordId) this.mcpReviewRecords.set(source.recordId, { workspaceId, generation, epoch: this.epoch });
    return value;
  }
  async describeMcpReview(recordId: string, workspaceId: string, generation: string): Promise<McpReviewDetail> {
    this.assertMcpReviewScope(workspaceId, generation, recordId);
    const value = await this.workspaceRequest("workspace.extensions.review.describe", { recordId });
    this.assertMcpReviewScope(workspaceId, generation, recordId); return mcpReviewDetail(value, workspaceId, generation, recordId);
  }
  async decideMcpReview(action: "inspect" | "approve" | "revoke", recordId: string, workspaceId: string, generation: string): Promise<McpReviewDetail> {
    this.assertMcpReviewScope(workspaceId, generation, recordId);
    if (!["inspect", "approve", "revoke"].includes(action)) throw new WorkspaceViewError("ws.notice.scopeChanged");
    const value = await this.workspaceRequest("workspace.extensions.review." + action, { recordId, confirmed: true });
    this.assertMcpReviewScope(workspaceId, generation, recordId); return mcpReviewDetail(value, workspaceId, generation, recordId);
  }
  async cancelMcpReview(recordId: string, workspaceId: string, generation: string): Promise<void> {
    this.assertMcpReviewScope(workspaceId, generation, recordId);
    await this.workspaceRequest("workspace.extensions.review.cancel", { recordId }); this.mcpReviewRecords.delete(recordId);
  }
  async runtimeProxy(workspaceId: string, generation: string): Promise<WorkspaceRuntimeProxyView> {
    this.assertRuntimeProxyScope(workspaceId, generation);
    const value = await this.workspaceRequest<unknown>("workspace.runtime.proxy.get");
    return runtimeProxyView(value, workspaceId, generation);
  }
  async saveRuntimeProxy(proxyUrl: string | null, expectedRevision: number, workspaceId: string, generation: string): Promise<WorkspaceRuntimeProxyView> {
    this.assertRuntimeProxyScope(workspaceId, generation);
    const value = await this.workspaceRequest<unknown>("workspace.runtime.proxy.set", { proxyUrl, expectedRevision });
    return runtimeProxyView(value, workspaceId, generation);
  }
  /** Core G4. The guide has an entry only when Core advertises it and Desk has all three steps (see ONBOARDING_STEPS_READY). */
  supportsOnboarding(): boolean { return ONBOARDING_STEPS_READY && this.rpc.supportsCapability?.(ONBOARDING_CAPABILITY) === true; }
  async onboarding(workspaceId: string, generation: string): Promise<OnboardingProgress> {
    this.assertRuntimeProxyScope(workspaceId, generation);
    if (this.rpc.supportsCapability?.(ONBOARDING_CAPABILITY) !== true) throw new WorkspaceViewError("ws.onboarding.unavailable");
    return onboardingView(await this.workspaceRequest<unknown>("workspace.onboarding.get"));
  }
  /** Saves progress only; never creates colleagues or changes engine preferences (contract G4). */
  async saveOnboarding(fields: OnboardingFields, expectedRevision: number, workspaceId: string, generation: string): Promise<OnboardingProgress> {
    this.assertRuntimeProxyScope(workspaceId, generation);
    if (this.rpc.supportsCapability?.(ONBOARDING_CAPABILITY) !== true) throw new WorkspaceViewError("ws.onboarding.unavailable");
    const { runId, step, engineChoice, thirdPartySkipped, dismissed, completedAt } = fields;
    return onboardingView(await this.workspaceRequest<unknown>("workspace.onboarding.set", { expectedRevision, runId, step, engineChoice, thirdPartySkipped, dismissed, completedAt }));
  }
  /** A visible card can retry a stale negative scan. Keep retries bounded even when Core returns
   * the same result (the pinned Core does not distinguish all per-candidate timeouts). */
  retryRuntimeDiscovery(workspaceId: string, generation: string): Promise<void> | undefined {
    const workspace = this.view.workspace, detection = workspace?.runtimes?.detection;
    if (this.syntheticOnly || this.executionMode !== "workspace" || workspace?.workspaceId !== workspaceId
        || workspace.resourceGeneration !== generation || !detection?.completedAt || detection.running
        || !workspace.runtimes?.options.some(row => !row.registered && (row.state === "not_installed" || row.unavailableReason === "not_installed"))) return;
    const active = this.runtimeScans.get(JSON.stringify([workspaceId, generation]));
    if (active) return active;
    const now = Date.now(), completed = Date.parse(detection.completedAt);
    if (!Number.isFinite(completed) || now - completed < 30_000 || now - this.lastAutomaticRuntimeScan < 60_000) return;
    this.lastAutomaticRuntimeScan = now;
    return this.scanRuntimes();
  }
  async detectRuntimes(): Promise<void> {
    const key = this.runtimeBindingKey(), epoch = this.epoch;
    this.runtimeModelRequests.set(key, ++this.runtimeModelRequest);
    try { await this.scanRuntimes(); }
    catch (cause) {
      if (epoch === this.epoch && key === this.runtimeBindingKey()) { this.runtimeModelFailures.add(key); this.update({}); }
      throw cause;
    }
  }
  private scanRuntimes(): Promise<void> {
    const workspace = this.view.workspace;
    const scanKey = JSON.stringify([workspace?.workspaceId, workspace?.resourceGeneration]);
    const inFlight = this.runtimeScans.get(scanKey);
    if (inFlight) return inFlight;
    const scan = this.workspaceRequest<WorkspaceDevSnapshot["runtimes"]>("workspace.runtime.detect").then(async result => {
      const current = this.view.workspace;
      if (current?.workspaceId === workspace?.workspaceId && current?.resourceGeneration === workspace?.resourceGeneration) {
        const incompleteCount = Array.isArray(result?.detection?.incomplete) ? result.detection.incomplete.length : 0;
        if (incompleteCount > 0) console.warn("[workspace.runtime.detect]", { classification: "probe_incomplete", incompleteCount });
        await this.refresh();
      }
    }, error => {
      if (this.view.workspace?.workspaceId === workspace?.workspaceId && this.view.workspace?.resourceGeneration === workspace?.resourceGeneration) {
        const classification = error instanceof WorkspaceRpcWaitError ? "transport_timeout"
          : error instanceof WorkspaceViewError ? "stale_workspace"
          : typeof error === "object" && error !== null && "code" in error ? "rpc_rejected" : "transport_failed";
        console.warn("[workspace.runtime.detect]", { classification });
      }
      throw error;
    }).finally(() => { this.runtimeScans.delete(scanKey); });
    this.runtimeScans.set(scanKey, scan);
    return scan;
  }
  async codexLoginInstructions(): Promise<{ runtimeId: "codex"; shell: "posix" | "powershell"; command: string }> {
    const result = await this.workspaceRequest<{ runtimeId: "codex"; shell: "posix" | "powershell"; command: string }>("workspace.runtime.loginInstructions", { runtimeId: "codex" });
    if (result.runtimeId !== "codex" || !["posix", "powershell"].includes(result.shell) || typeof result.command !== "string" || !result.command.trim() || result.command.length > 32_768 || /[\r\n\0]/.test(result.command)) throw new Error("Invalid private Codex login guidance");
    return result;
  }
  async registerLocalRuntime(runtimeId: string, fingerprint: string, workspaceId: string, generation: string, loginSource: RuntimeLoginSource): Promise<void> {
    if (loginSource !== "host" && loginSource !== "isolated") throw new WorkspaceViewError("ws.notice.invalidView");
    if (this.view.workspaceId !== workspaceId || this.view.workspace?.resourceGeneration !== generation) throw new WorkspaceViewError("ws.notice.localConfirmationExpired");
    await this.workspaceRequest("workspace.runtime.registerLocal", { runtimeId, fingerprint, approved: true, loginSource }); await this.refresh();
  }
  async listRuntimeModels(runtimeId: string): Promise<WorkspaceRuntimeModels> {
    const workspace = this.view.workspace, epoch = this.epoch, key = this.runtimeBindingKey();
    const bound = workspace?.agents.find(row => row.agentId === workspace.selectedAgentId)?.runtime?.id === runtimeId;
    const request = ++this.runtimeModelRequest;
    if (bound) this.runtimeModelRequests.set(key, request);
    const current = () => bound && epoch === this.epoch && key === this.runtimeBindingKey() && this.runtimeModelRequests.get(key) === request;
    try {
      const result = await this.workspaceRequest<WorkspaceRuntimeModels>("workspace.runtime.listModels", { runtimeId });
      if (result.runtimeId !== runtimeId || result.source !== undefined && result.source !== "live" && result.source !== "documented" || !Number.isSafeInteger(result.revision) || !Array.isArray(result.models)
        || result.selectedEffort !== undefined && result.selectedEffort !== null && typeof result.selectedEffort !== "string"
        || result.models.some(row => typeof row.id !== "string" || typeof row.label !== "string"
          || row.supportedReasoningEfforts !== undefined && (!Array.isArray(row.supportedReasoningEfforts)
            || row.supportedReasoningEfforts.some(level => typeof level !== "string"))
          || row.defaultReasoningEffort !== undefined && typeof row.defaultReasoningEffort !== "string")) throw new WorkspaceViewError("ws.notice.invalidView");
      if (current()) {
        if (result.models.length) this.runtimeModelFailures.delete(key); else this.runtimeModelFailures.add(key);
        this.update({});
      }
      return result;
    } catch (cause) {
      if (current()) { this.runtimeModelFailures.add(key); this.update({}); }
      throw cause;
    }
  }
  async selectRuntimeModel(runtimeId: string, modelId: string, expectedRevision: number, effort?: string | null): Promise<void> {
    await this.workspaceRequest("workspace.runtime.selectModel", { runtimeId, modelId, expectedRevision, ...(effort !== undefined ? { effort } : {}) });
    await this.refresh();
  }
  supportsRuntimeForm(): boolean { return this.rpc.supportsCapability?.("workspace.runtime-form.v1") === true; }
  /** One engine's form data. A draft engine may be read; it grants nothing until Apply. */
  async runtimeFormOptions(runtimeId: string, agentId?: string): Promise<WorkspaceRuntimeFormOptions> {
    if (!this.supportsRuntimeForm()) throw new WorkspaceViewError("ws.rf.upgrade");
    const result = await this.workspaceRequest<WorkspaceRuntimeFormOptions>("workspace.runtime.formOptions", { runtimeId, ...(agentId ? { agentId } : {}) });
    const text = (value: unknown) => value === null || typeof value === "string";
    if (!result || result.runtimeId !== runtimeId || !RUNTIME_USES.includes(result.use) || !text(result.version) || !text(result.path) || !text(result.fingerprint)
      || !text(result.defaultModelId) || !["live", "official", "engine_default", "none"].includes(result.modelSource) || typeof result.effortSupported !== "boolean"
      || !Number.isSafeInteger(result.revision) || !Array.isArray(result.models) || result.models.length > 256 || !Array.isArray(result.sharedWith)
      || result.models.some(row => typeof row.id !== "string" || typeof row.label !== "string" || row.supportedReasoningEfforts !== undefined
        && (!Array.isArray(row.supportedReasoningEfforts) || row.supportedReasoningEfforts.some(level => typeof level !== "string")))
      || result.selected !== null && (typeof result.selected !== "object" || !text(result.selected.modelId) || !text(result.selected.effort))
      || result.sharedWith.some(row => typeof row?.agentId !== "string" || typeof row.displayName !== "string")) throw new WorkspaceViewError("ws.notice.invalidView");
    return result;
  }
  /**
   * The colleague form's single Apply. Core validates everything, then confirms, switches and saves the
   * model in order. A fresh conversation is the existing Desk-only reset, applied only when the engine changed.
   */
  async applyRuntimeForm(agent: WorkspaceDevAgent, input: WorkspaceRuntimeFormInput, sessionRestart: WorkspaceSessionRestart = "keep"): Promise<WorkspaceRuntimeFormResult> {
    if (!this.supportsRuntimeForm()) throw new WorkspaceViewError("ws.rf.upgrade");
    if (!agent.configRevision || !agent.agentEpoch || (sessionRestart !== "keep" && sessionRestart !== "fresh")) throw new WorkspaceViewError("ws.notice.invalidView");
    const workspace = this.view.workspace, key = this.key(), epoch = this.epoch;
    const switching = input.runtimeId !== agent.runtime.id;
    if (!workspace || this.nativeResets.has(key) || switching && sessionRestart === "fresh" && !this.freshRestartAllowed(workspace, agent, key)) throw new WorkspaceViewError("ws.notice.scopeChanged");
    const targetKey = JSON.stringify([workspace.workspaceId, workspace.resourceGeneration, agent.agentId]);
    if (this.runtimeChanges.has(targetKey)) throw new WorkspaceViewError("ws.notice.scopeChanged");
    this.runtimeChanges.add(targetKey); this.update({});
    try {
      const result = await this.workspaceRequest<WorkspaceRuntimeFormResult>("workspace.agents.applyRuntimeForm", { agentId: agent.agentId, runtimeId: input.runtimeId,
        configRevision: agent.configRevision, agentEpoch: agent.agentEpoch, ...(input.confirm ? { confirm: input.confirm } : {}), ...(input.model ? { model: input.model } : {}) });
      if (!result || !Array.isArray(result.applied) || result.applied.some(step => !["confirm", "runtime", "model"].includes(step))) throw new WorkspaceViewError("ws.notice.invalidView");
      if (result.applied.includes("runtime") && sessionRestart === "fresh") this.resetDeskSession(workspace, key, epoch, agent);
      this.overviewCache.delete(agent.agentId);
      if (epoch === this.epoch && key === this.key()) await this.refresh();
      return { applied: result.applied, ...(result.failed && typeof result.failed.message === "string" ? { failed: { step: String(result.failed.step), message: result.failed.message } } : {}) };
    } finally { this.runtimeChanges.delete(targetKey); this.update({}); }
  }
  private freshRestartAllowed(workspace: WorkspaceDevSnapshot, agent: WorkspaceDevAgent, key: string): boolean {
    return workspace.selectedAgentId === agent.agentId && !this.pending.has(key) && !this.view.sending && !this.view.pendingUnknown
      && !["running", "draining"].includes(workspace.conversation.state) && !workspace.conversation.pendingQuestion && !workspace.conversation.pendingInteractions?.length;
  }
  /** Desk-only reset: never claim or send an engine-session restart. Keep Core history and task bindings. */
  private resetDeskSession(workspace: WorkspaceDevSnapshot, key: string, epoch: number, agent: WorkspaceDevAgent): void {
    this.cancelReply();
    this.drafts.delete(key);
    this.localHistoryStarts.set(key, { sessionId: workspace.conversation.sessionId, offset: workspace.conversation.history.length,
      boundary: replyHistoryBoundary(workspace.conversation.history[workspace.conversation.history.length - 1]) });
    const identity = workspaceRecoveryIdentity(workspace.conversation);
    if (identity) this.dismissedRecovery.set(key, identity);
    this.overviewCache.delete(agent.agentId);
    if (epoch === this.epoch && key === this.key()) this.update({ draft: "", localHistoryStart: workspace.conversation.history.length, dismissedRecoveryIdentity: identity });
  }
  /** Explicit main-Hara banner action; never called by loading/refresh/migration. */
  async upgradeMainPermissionTier(target: MainPermissionUpgradeTarget): Promise<void> {
    const current = mainPermissionUpgrade(this.view, this.supportsRuntimePermissions(), this.runtimePlatform());
    if (!current || current.disabled || !sameMainPermissionUpgrade(current.target, target)) return;
    const epoch = this.epoch, key = this.key();
    try { await this.setAgentPermissionTier(current.agent, "full-protected"); }
    catch {
      if (epoch !== this.epoch || key !== this.key()) return;
      // A lost ACK is not a reason to resend. Read current authority once.
      try { await this.refresh(); } catch { /* keep the unconfirmed result visible */ }
      if (epoch === this.epoch && key === this.key()
        && this.view.workspace?.agents.find(row => row.agentId === target.agentId)?.permissionTier !== "full-protected")
        this.update({ error: "ws.permissions.mainUpgradeUnconfirmed" });
    }
  }
  async setAgentPermissionTier(agent: WorkspaceDevAgent, permissionTier: RuntimePermissionTier): Promise<void> {
    if (!this.supportsRuntimePermissions()) throw new WorkspaceViewError("ws.permissions.upgrade");
    if (!agent.configRevision || !agent.agentEpoch || !["full-protected", "controlled"].includes(permissionTier)) throw new WorkspaceViewError("ws.notice.invalidView");
    if (!this.runtimePlatform().permissionTiers.includes(permissionTier)) throw new WorkspaceViewError("ws.permissions.unavailableHere");
    const workspace = this.view.workspace, epoch = this.epoch, key = this.key();
    if (!workspace || !workspace.agents.some(row => row.agentId === agent.agentId && row.configRevision === agent.configRevision && row.agentEpoch === agent.agentEpoch)
      || ["running", "draining"].includes(workspace.conversation.state) || this.view.sending || this.view.pendingUnknown) throw new WorkspaceViewError("ws.permissions.busy");
    const targetKey = JSON.stringify([workspace.workspaceId, workspace.resourceGeneration, agent.agentId]);
    if (this.runtimeChanges.has(targetKey)) throw new WorkspaceViewError("ws.notice.scopeChanged");
    this.runtimeChanges.add(targetKey); this.update({});
    try {
      await this.workspaceRequest("workspace.agents.setPermissionTier", { agentId: agent.agentId, permissionTier, configRevision: agent.configRevision, agentEpoch: agent.agentEpoch });
      this.overviewCache.delete(agent.agentId);
      if (epoch !== this.epoch || key !== this.key()) return;
      await this.refresh();
      if (epoch === this.epoch && this.view.workspace?.agents.find(row => row.agentId === agent.agentId)?.permissionTier !== permissionTier) throw new WorkspaceViewError("ws.notice.invalidView");
    } finally { this.runtimeChanges.delete(targetKey); this.update({}); }
  }
  async setAgentRuntime(agent: WorkspaceDevAgent, runtimeId: AgentRuntimeId, sessionRestart: WorkspaceSessionRestart = "keep"): Promise<void> {
    if (!agent.configRevision || !agent.agentEpoch) throw new WorkspaceViewError("ws.notice.invalidView");
    const workspace = this.view.workspace, key = this.key(), epoch = this.epoch;
    if (!workspace || this.nativeResets.has(key) || (sessionRestart !== "keep" && sessionRestart !== "fresh")
      || (sessionRestart === "fresh" && (workspace.selectedAgentId !== agent.agentId || this.pending.has(key) || this.view.sending || this.view.pendingUnknown
        || ["running", "draining"].includes(workspace.conversation.state) || workspace.conversation.pendingQuestion
        || workspace.conversation.pendingInteractions?.length))) throw new WorkspaceViewError("ws.notice.scopeChanged");
    const targetKey = JSON.stringify([workspace.workspaceId, workspace.resourceGeneration, agent.agentId]);
    if (this.runtimeChanges.has(targetKey)) throw new WorkspaceViewError("ws.notice.scopeChanged");
    this.runtimeChanges.add(targetKey); this.update({});
    try {
      await this.workspaceRequest("workspace.agents.setRuntime", { agentId: agent.agentId, runtimeId, configRevision: agent.configRevision, agentEpoch: agent.agentEpoch });
      // Desk-only reset: never claim or send an engine-session restart. Keep Core history and task bindings.
      if (sessionRestart === "fresh") this.resetDeskSession(workspace, key, epoch, agent);
      if (epoch !== this.epoch || key !== this.key()) return;
      await this.refresh();
      if (epoch === this.epoch && this.view.workspace?.agents.find(row => row.agentId === agent.agentId)?.runtime.id !== runtimeId)
        throw new WorkspaceViewError("ws.notice.invalidView");
    } finally { this.runtimeChanges.delete(targetKey); this.update({}); }
  }
  supportsAgentAppearance(): boolean { return this.rpc.supportsCapability?.("workspace.agents.appearance.v1") === true; }
  supportsAgentArchive(): boolean { return this.rpc.supportsCapability?.("workspace.agents.archive.v1") === true; }
  /** Host OS write protection and the tiers it can run (decision B). Older Cores are treated as macOS. */
  runtimePlatform(): WorkspaceRuntimePlatform { return this.rpc.runtimePlatform?.() ?? DEFAULT_RUNTIME_PLATFORM; }
  async agentArchiveStatus(agent: WorkspaceDevAgent): Promise<WorkspaceDevArchiveStatus> {
    const workspace = this.view.workspace, epoch = this.epoch;
    if (!workspace || !this.supportsAgentArchive() || agent.kind !== "colleague" || agent.state !== "active") throw new WorkspaceViewError("ws.notice.invalidView");
    const result = await this.workspaceRequest<WorkspaceDevArchiveStatus>("workspace.agents.archiveStatus", { agentId: agent.agentId, configRevision: agent.configRevision, agentEpoch: agent.agentEpoch });
    if (epoch !== this.epoch || this.view.workspace?.workspaceId !== workspace.workspaceId || this.view.workspace.resourceGeneration !== workspace.resourceGeneration)
      throw new WorkspaceViewError("ws.notice.scopeChanged");
    if (!result || result.workspaceId !== workspace.workspaceId || result.resourceGeneration !== workspace.resourceGeneration || result.agentId !== agent.agentId
      || result.configRevision !== agent.configRevision || result.agentEpoch !== agent.agentEpoch || !Number.isSafeInteger(result.scheduledTasks) || result.scheduledTasks < 0 || result.scheduledTasks > 4096
      || !Array.isArray(result.runs) || result.runs.length > 1024
      || result.runs.some(row => !row || typeof row.runId !== "string" || !row.runId || row.runId.length > 200 || typeof row.taskId !== "string" || row.taskId.length > 200
        || typeof row.title !== "string" || row.title.length > 160 || !["chat", "group"].includes(row.kind) || !["running", "draining"].includes(row.state)) || new Set(result.runs.map(row => row.runId)).size !== result.runs.length) throw new WorkspaceViewError("ws.notice.invalidView");
    return result;
  }
  async setAgentArchived(agent: WorkspaceDevAgent, archived: boolean, confirmation?: WorkspaceDevArchiveStatus): Promise<{ agent: WorkspaceDevAgent; pausedSchedules: number; stoppedTasks?: number }> {
    const workspace = this.view.workspace, epoch = this.epoch;
    if (!workspace || !this.supportsAgentArchive() || !agent.configRevision || !agent.agentEpoch || agent.kind === "main")
      throw new WorkspaceViewError("ws.notice.invalidView");
    const workspaceId = workspace.workspaceId, generation = workspace.resourceGeneration;
    if (confirmation && (!archived || confirmation.workspaceId !== workspaceId || confirmation.resourceGeneration !== generation || confirmation.agentId !== agent.agentId
      || confirmation.configRevision !== agent.configRevision || confirmation.agentEpoch !== agent.agentEpoch)) throw new WorkspaceViewError("ws.notice.scopeChanged");
    const result = await this.workspaceRequest<{ agent: WorkspaceDevAgent; pausedSchedules: number; stoppedTasks?: number }>("workspace.agents.setArchived", {
      agentId: agent.agentId, archived, configRevision: agent.configRevision, agentEpoch: agent.agentEpoch, ...(confirmation ? { confirmedRunIds: confirmation.runs.map(row => row.runId) } : {}) });
    if (epoch !== this.epoch || this.view.workspace?.workspaceId !== workspaceId || this.view.workspace.resourceGeneration !== generation)
      throw new WorkspaceViewError("ws.notice.scopeChanged");
    if (!result || result.agent?.agentId !== agent.agentId || result.agent.kind !== "colleague" || result.agent.state !== (archived ? "archived" : "active")
      || result.agent.configRevision !== agent.configRevision || result.agent.agentEpoch !== agent.agentEpoch + 1
      || !Number.isSafeInteger(result.pausedSchedules) || result.pausedSchedules < 0 || result.stoppedTasks !== undefined && (!Number.isSafeInteger(result.stoppedTasks) || result.stoppedTasks < 0 || result.stoppedTasks > 1024)) throw new WorkspaceViewError("ws.notice.invalidView");
    if (archived && this.view.agentId === agent.agentId) {
      const main = workspace.agents.find(row => row.kind === "main");
      if (main) await this.selectAgent(main.agentId); else await this.refresh();
    } else await this.refresh();
    if (this.view.workspace?.workspaceId !== workspaceId || this.view.workspace.resourceGeneration !== generation)
      throw new WorkspaceViewError("ws.notice.scopeChanged");
    return result;
  }
  async updateAgentPersona(agent: WorkspaceDevAgent, patch: WorkspaceAgentProfilePatch, expectedScope?: string): Promise<void> {
    if (!agent.configRevision || !agent.agentEpoch || !patch || typeof patch !== "object" || Array.isArray(patch)
      || Object.entries(patch).some(([key, value]) => !["displayName", "title", "emoji", "avatar", "accent", "avatarStyle"].includes(key) || value !== undefined && typeof value !== "string")) throw new WorkspaceViewError("ws.notice.invalidView");
    const values = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as WorkspaceAgentProfilePatch;
    if (!Object.keys(values).length) return;
    const workspace = this.view.workspace, epoch = this.epoch;
    const current = workspace?.agents.find(row => row.agentId === agent.agentId);
    if (!current || current.configRevision !== agent.configRevision || current.agentEpoch !== agent.agentEpoch
      || expectedScope !== undefined && expectedScope !== this.mediaScope) throw new WorkspaceViewError("ws.notice.scopeChanged");
    const appearance = values.accent !== undefined || values.avatarStyle !== undefined;
    if (appearance) {
      if (!this.supportsAgentAppearance() || current.kind !== "colleague" || current.state !== "active"
        || values.accent !== undefined && agentAccent(values.accent) !== values.accent
        || values.avatarStyle !== undefined && !agentAvatarStyle(values.avatarStyle)) throw new WorkspaceViewError("ws.notice.invalidView");
      if (!expectedScope || workspace?.selectedAgentId !== agent.agentId) throw new WorkspaceViewError("ws.notice.scopeChanged");
    }
    // Fill the RPC-required name from the raw snapshot, not a localized presentation label.
    const profile = { displayName: current.identity.displayName, ...values };
    try {
      await this.workspaceRequest("workspace.agents.updatePersona", { agentId: agent.agentId, input: { profile }, configRevision: agent.configRevision, agentEpoch: agent.agentEpoch });
    } catch (error) {
      if (appearance && (error instanceof WorkspaceRpcWaitError || error instanceof WorkspaceViewError
        && (error.messageKey === "ws.rpc.disconnected" || error.messageKey === "ws.rpc.transportLost"))) {
        if (epoch === this.epoch && expectedScope === this.mediaScope && this.supportsAgentAppearance()) await this.refresh();
        throw new WorkspaceViewError("ws.profileSheet.appearance.saveUnconfirmed");
      }
      throw error;
    }
    await this.refresh();
    if (appearance && (epoch !== this.epoch || expectedScope !== this.mediaScope)) throw new WorkspaceViewError("ws.notice.scopeChanged");
  }
  async renameWorkspace(label: string, workspaceId: string): Promise<void> {
    if (this.view.workspaceId !== workspaceId || !this.view.directory) throw new WorkspaceViewError("ws.notice.scopeChanged");
    await this.workspaceRequest("workspace.rename", { label, expectedRevision: this.view.directory.revision });
    await this.loadDirectory(); if (this.view.workspaceId === workspaceId) await this.refresh();
  }
  async preferences(): Promise<WorkspacePreferenceView> { return this.rpc.request("workspace.preferences.get", {}); }
  async savePreference(theme: string, expectedRevision: number): Promise<WorkspacePreferenceView> { return this.rpc.request("workspace.preferences.set", { theme, expectedRevision }); }
  /**
   * G1, per workspace (Jeff 2026-11-12; Core contract reply 2026-11-13): engine for colleagues created later in this workspace;
   * null restores Pi-first. Never probes or starts an engine. Old Cores do not advertise the capability, so the entry is hidden.
   */
  supportsDefaultRuntime(): boolean { return this.rpc.supportsCapability?.("workspace.default-runtime.v1") === true; }
  async defaultRuntime(workspaceId: string, generation: string): Promise<WorkspaceDefaultRuntimeView> {
    this.assertRuntimeProxyScope(workspaceId, generation);
    if (!this.supportsDefaultRuntime()) throw new WorkspaceViewError("ws.notice.invalidView");
    return defaultRuntimeView(await this.workspaceRequest<unknown>("workspace.defaultRuntime.get"), workspaceId);
  }
  async saveDefaultRuntime(defaultRuntimeId: string | null, expectedRevision: number, workspaceId: string, generation: string): Promise<WorkspaceDefaultRuntimeView> {
    this.assertRuntimeProxyScope(workspaceId, generation);
    if (!this.supportsDefaultRuntime()) throw new WorkspaceViewError("ws.notice.invalidView");
    return defaultRuntimeView(await this.workspaceRequest<unknown>("workspace.defaultRuntime.set", { expectedRevision, defaultRuntimeId }), workspaceId);
  }
  /** Core G2. The guide's «Create» appears only when Core advertises batch creation; old Cores keep the draft savable only. */
  supportsCreateBatch(): boolean { return this.rpc.supportsCapability?.(CREATE_BATCH_CAPABILITY) === true; }
  /**
   * Explicit, user-pressed creation of up to eight colleagues. `expectedCatalogRevision` is the snapshot's Agent catalog
   * revision; a retry of failed rows passes the revision the previous reply returned. Refreshes afterwards so the new
   * colleagues appear in the list.
   */
  async createColleagues(runId: string, rows: CreateBatchRow[], expectedCatalogRevision: number, workspaceId: string, generation: string): Promise<CreateBatchView> {
    this.assertRuntimeProxyScope(workspaceId, generation);
    if (!this.supportsCreateBatch() || !rows.length || rows.length > CREATE_BATCH_LIMIT) throw new WorkspaceViewError("ws.notice.invalidView");
    const view = createBatchView(await this.workspaceRequest<unknown>("workspace.agents.createBatch", { expectedCatalogRevision, runId, rows }), runId, rows);
    await this.refresh().catch(() => undefined);
    return view;
  }
  async saveDisplayPreference(executionDetails: "brief" | "detailed", collapseDetails: boolean): Promise<WorkspacePreferenceView> {
    const current = await this.preferences(); return this.rpc.request("workspace.preferences.set", { theme: current.theme, expectedRevision: current.revision, executionDetails, collapseDetails });
  }
  async saveTimingDiagnosticsPreference(alwaysShowTimingDiagnostics: boolean): Promise<WorkspacePreferenceView> {
    const current = await this.preferences(); return this.rpc.request("workspace.preferences.set", { theme: current.theme, expectedRevision: current.revision, alwaysShowTimingDiagnostics });
  }
  async saveUpdatePreferences(updates: UpdatePreferences, patch?: Partial<UpdatePreferences>): Promise<void> {
    const current = await this.preferences();
    await this.rpc.request("workspace.preferences.set", { theme: current.theme, expectedRevision: current.revision,
      updates: patch ? { ...updates, ...current.updates, ...patch } : updates });
  }
  async activity(): Promise<{ running: number }> { return this.rpc.request("workspace.activity", {}); }
  async prepareUpdate(): Promise<{ id: string }> { return this.rpc.request("workspace.update.prepare", { approved: true }); }
  async releaseUpdate(id: string): Promise<void> { await this.rpc.request("workspace.update.release", { id }); }
  async proposeRuntime(runtimeId: string): Promise<RuntimeApprovalCard> {
    const workspace = this.view.workspace; if (!workspace) throw new WorkspaceViewError("ws.notice.selectWorkspace"); const epoch = this.epoch;
    const card = await this.rpc.request<Omit<RuntimeApprovalCard, "workspaceId" | "resourceGeneration" | "viewEpoch">>("workspace.runtime.propose",
      { workspaceId: workspace.workspaceId, expectedGeneration: workspace.resourceGeneration, runtimeId });
    if (epoch !== this.epoch) throw new WorkspaceViewError("ws.notice.installViewChanged");
    return { ...card, workspaceId: workspace.workspaceId, resourceGeneration: workspace.resourceGeneration, viewEpoch: epoch };
  }
  async approveRuntime(card: RuntimeApprovalCard, approved: boolean, loginSource: RuntimeLoginSource): Promise<void> {
    if (loginSource !== "host" && loginSource !== "isolated") throw new WorkspaceViewError("ws.notice.invalidView");
    const workspace = this.view.workspace;
    if (!workspace || workspace.workspaceId !== card.workspaceId || workspace.resourceGeneration !== card.resourceGeneration || card.viewEpoch !== this.epoch) throw new WorkspaceViewError("ws.notice.installScopeMismatch");
    await this.rpc.request("workspace.runtime.approve", { workspaceId: card.workspaceId, expectedGeneration: card.resourceGeneration, proposalId: card.id, approved, loginSource });
    await this.refresh();
  }
  async cancelRuntime(operationId: string): Promise<void> {
    const workspace = this.view.workspace; if (!workspace) return;
    await this.rpc.request("workspace.runtime.cancel", { workspaceId: workspace.workspaceId, expectedGeneration: workspace.resourceGeneration, operationId });
    await this.refresh();
  }
  private async addConnection(method: string): Promise<void> {
    const workspace = this.view.workspace; if (!workspace) return; const epoch = this.epoch;
    try {
      await this.rpc.request(method, { workspaceId: workspace.workspaceId,
        expectedGeneration: workspace.resourceGeneration, expectedRevision: workspace.connections.revision });
      if (epoch === this.epoch) await this.refresh();
    } catch (error) { if (epoch === this.epoch) this.update({ ...workspaceErrorState(error) }); }
  }
  supportsInteractionLifecycle(): boolean { return this.rpc.supportsCapability?.(INTERACTION_LIFECYCLE) === true; }
  supportsRateLimitWait(): boolean { return this.rpc.supportsCapability?.(RATE_LIMIT_WAIT_CAPABILITY) === true; }
  supportsQuestionWithdrawal(): boolean { return this.rpc.supportsCapability?.(QUESTION_WITHDRAWAL_CAPABILITY) === true; }
  async pauseRateLimit(runId: string): Promise<void> {
    const w = this.view.workspace;
    if (!w || !this.supportsRateLimitWait() || w.conversation.state !== "running"
      || w.conversation.runId !== runId || readRateLimit(w.conversation.rateLimit, runId)?.state !== "waiting") return;
    const key = this.key();
    if (this.rateLimitPauses.has(key)) return;
    const epoch = this.epoch;
    this.rateLimitPauses.add(key);
    try {
      await this.rpc.request("workspace.session.pause-rate-limit", { workspaceId: w.workspaceId,
        expectedGeneration: w.resourceGeneration, agentId: w.selectedAgentId, runId });
    } catch {
      // The wait may have ended while the request was in flight. Read back current state once.
    } finally {
      try { if (this.epoch === epoch) await this.refresh(); }
      finally { this.rateLimitPauses.delete(key); }
    }
  }
  followUpQuestionFromDraft(questionId: string): Promise<void> {
    return this.sendSession(false, undefined, undefined, questionId);
  }
  supportsUserQuestions(): boolean { return this.rpc.supportsCapability?.("workspace.user-interaction.v1") === true; }
  async pauseQuestion(questionId: string): Promise<void> {
    const w = this.view.workspace;
    if (!w || w.conversation.pendingQuestion?.id !== questionId || !this.supportsUserQuestions() || this.view.sending || this.view.pendingUnknown) return;
    const key = this.key(); if (this.questionPauses.has(key)) return; this.questionPauses.add(key); this.update({ sending: true, error: "" });
    try { await this.rpc.request("workspace.session.pause-question", { workspaceId: w.workspaceId, expectedGeneration: w.resourceGeneration, agentId: w.selectedAgentId, questionId }); }
    catch { if (this.key() === key) this.update({ error: "ws.question.pauseUnknown" }); }
    finally { this.questionPauses.delete(key); if (this.key() === key) this.update({ sending: false }); await this.refresh(); }
  }
  supportsAsyncQuestions(): boolean { return this.rpc.supportsCapability?.("workspace.interaction.v2") === true; }
  /** Answer one open async card of the running task. It is a scoped state write, never a new message/task. */
  async answerAsync(questionId: string, message: string, fromDraft = false): Promise<void> {
    const w = this.view.workspace, key = this.key(), text = message.trim();
    if (!w || !key || !text || text === "/continue" || !this.supportsAsyncQuestions()) return;
    if (!workspaceAsyncAsks(w.conversation).some(row => row.requestId === questionId)
      || this.supportsInteractionLifecycle() && closedInteractions(w.conversation.closedInteractions).some(row => row.requestId === questionId)) { this.update({ error: "ws.question.stale" }); return; }
    const flight = `${key}:${questionId}`; if (this.asyncAnswers.has(flight)) return; this.asyncAnswers.add(flight);
    try {
      await this.rpc.request("workspace.session.answer-async", { workspaceId: w.workspaceId, expectedGeneration: w.resourceGeneration, agentId: w.selectedAgentId, questionId, message: text });
      if (fromDraft && this.drafts.get(key)?.trim() === text) { this.drafts.set(key, ""); if (this.key() === key) this.update({ draft: "" }); }
    } catch { if (this.key() === key) this.update({ error: "ws.question.async.unknown" }); }
    finally { this.asyncAnswers.delete(flight); if (this.key() === key) await this.refresh(); }
  }
  async answer(questionId: string, message: string, fromDraft = false): Promise<void> {
    const conversation = this.view.workspace?.conversation;
    const recovery = this.supportsChatRecovery() && conversation?.recoveryQuestion?.reason === "tool_problem" ? conversation.recoveryQuestion : null;
    if ((conversation?.pendingQuestion ?? recovery)?.id !== questionId) { this.update({ error: "ws.question.stale" }); return; }
    return this.send(false, { questionId, message, fromDraft });
  }
  supportsQuestionDecisions(): boolean { return this.rpc.supportsCapability?.("workspace.question-decisions.v1") === true; }

  async decideQuestion(questionId: string, requested: WorkspaceQuestionDecision): Promise<void> {
    const workspace = this.view.workspace, conversation = workspace?.conversation;
    const recovery = this.supportsChatRecovery() ? conversation?.recoveryQuestion : null;
    const question = conversation?.pendingQuestion ?? recovery;
    const agent = workspace?.agents.find(row => row.agentId === workspace.selectedAgentId);
    if (!question || question.id !== questionId || agent?.runtime.id !== "pi" || this.view.freshTask || !this.supportsQuestionDecisions()) return;
    const details = workspaceQuestionDetails(question);
    if (requested.kind === "tool_problem") {
      if (question.reason !== "tool_problem" || !details.choices.some(choice => choice.action === requested.action)) return;
      await this.sendSession(false, { questionId, message: requested.action }, { kind: "tool_problem", action: requested.action });
      return;
    }
    const assumption = requested.assumption.trim();
    if (conversation?.pendingQuestion !== question || !details.canContinueWithAssumption || !assumption || assumption.length > 500
      || assumption !== this.view.draft.trim() || assumption === "/continue") return;
    await this.sendSession(false, { questionId, message: assumption, fromDraft: true }, { kind: "continue_with_assumption", assumption });
  }

  /** The chat composer is the only free-text input: while a sync question is pending, its draft answers
   * that displayed question through the same scoped answer path, and the draft clears once accepted. */
  async answerDraft(questionId = this.view.workspace?.conversation.pendingQuestion?.id): Promise<void> {
    if (questionId) return this.answer(questionId, this.view.draft, true);
  }

  /** User cleared chat / started new / explicitly declined resume: hide the Soft Dark resume card for this run. */
  dismissRecovery(): void {
    const workspace = this.view.workspace, key = this.key();
    if (!workspace || !key) return;
    const identity = workspaceRecoveryIdentity(workspace.conversation);
    if (!identity) return;
    this.dismissedRecovery.set(key, identity);
    this.update({ dismissedRecoveryIdentity: identity });
  }

  /** Soft Dark clear / new-context: suppress pending resume for the current unfinished run. History stays Core-owned. */
  clearConversationResume(): void { this.dismissRecovery(); }

  supportsChatRecovery(): boolean { return this.rpc.supportsCapability?.("workspace.chat-recovery.v1") === true; }

  prepareFreshTask(): void {
    const workspace = this.view.workspace, key = this.key();
    if (!workspace || !key || !this.supportsChatRecovery() || this.view.sending || this.pending.has(key)
      || ["running", "draining"].includes(workspace.conversation.state)) return;
    this.freshTaskScopes.set(key, workspace.conversation.sessionId);
    this.update({ freshTask: true });
  }

  cancelFreshTask(): void {
    const key = this.key();
    if (!key || this.pending.has(key)) return;
    this.freshTaskScopes.delete(key);
    this.update({ freshTask: false });
  }

  private acceptFreshTask(key: string, pending: PendingMessage): Partial<WorkspaceDevView> {
    if (pending.payload.startFresh !== true) return {};
    this.freshTaskScopes.delete(key);
    const identity = pending.replacedRecoveryIdentity ?? null;
    if (identity) this.dismissedRecovery.set(key, identity);
    return { freshTask: false, dismissedRecoveryIdentity: identity };
  }

  /** The user explicitly retires this native thread. No send, resume, model call or local history
   * rewrite accompanies the reset. Unknown transport outcomes stay latched until a scoped readback. */
  async newNativeSession(origin?: { snapshot: WorkspaceDevSnapshot; attemptId: string }): Promise<void> {
    const w = this.view.workspace, key = this.key(), native = w?.conversation.nativeSession;
    if (!w || !key || !native || !this.supportsNativeSessions() || !["codex", "pi", "claude"].includes(native.runtimeId)
      || w.agents.find(row => row.agentId === w.selectedAgentId)?.runtime.id !== native.runtimeId
      || this.view.sending || this.view.pendingUnknown || this.runtimeChanges.has(key) || this.pending.has(key) || this.nativeResets.has(key)
      || ["running", "draining"].includes(w.conversation.state) || w.conversation.pendingQuestion || w.conversation.pendingInteractions?.length) return;
    if (origin && (this.key(origin.snapshot) !== key || origin.snapshot.conversation.runId !== w.conversation.runId
      || origin.snapshot.conversation.revision !== w.conversation.revision
      || origin.snapshot.conversation.nativeSession?.revision !== native.revision
      || nativeSessionOriginAttempt(w.conversation, this.runtimeStageReports()) !== origin.attemptId)) return;
    const epoch = this.epoch, reset = { requestId: this.nonce(), state: "sending" as "sending" | "unknown" };
    this.nativeResets.set(key, reset); this.update({ sending: true, error: "", syncNotice: "" });
    try {
      const receipt = await this.rpc.request<{ requestId: string; revision: number }>("workspace.session.new", {
        workspaceId: w.workspaceId, expectedGeneration: w.resourceGeneration, agentId: w.selectedAgentId,
        expectedRevision: w.conversation.revision, expectedNativeRevision: native.revision, requestId: reset.requestId, approved: true });
      if (receipt.requestId !== reset.requestId || !Number.isSafeInteger(receipt.revision) || receipt.revision <= native.revision) throw new WorkspaceViewError("ws.notice.invalidReceipt");
      this.nativeResets.delete(key);
      const identity = workspaceRecoveryIdentity(w.conversation); if (identity) this.dismissedRecovery.set(key, identity);
      if (epoch === this.epoch && this.key() === key) {
        this.update({ sending: false, pendingUnknown: false }); await this.refresh();
        if (epoch === this.epoch && this.key() === key) this.update({ syncNotice: "ws.native.newReady" });
      }
    } catch (error) {
      if (this.nativeResets.get(key) !== reset) return; // a scoped snapshot already verified this nonce
      if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "number") {
        this.nativeResets.delete(key);
        if (this.key() === key) this.update({ sending: false, pendingUnknown: false, error: "ws.native.resetRejected" });
      } else {
        reset.state = "unknown";
        if (this.key() === key) {
          this.update({ sending: false, pendingUnknown: true, syncNotice: "ws.native.resetUnknown" });
          await this.refresh();
        }
      }
    } finally { this.update({}); }
  }

  async send(resume = false, answer?: { questionId: string; message: string; fromDraft?: boolean }): Promise<void> {
    return this.sendSession(resume, answer);
  }

  private async sendSession(resume: boolean, answer?: { questionId: string; message: string; fromDraft?: boolean }, decision?: WorkspaceQuestionDecision, followUpQuestionId?: string): Promise<void> {
    const workspace = this.view.workspace, key = this.key();
    if (!workspace || !key || this.runtimeChanges.has(key) || this.nativeResets.has(key) || this.view.sending || ["running", "draining"].includes(workspace.conversation.state)) return;
    const retained = this.pending.get(key);
    if (retained || this.questionPauses.has(key)) return;
    const selectedReply = this.view.replySelection;
    if (this.view.replyChoosing || this.view.replyNotice) return;
    if (selectedReply && (resume || answer || decision || followUpQuestionId
      || selectedReply.scope !== this.replyViewKey() || this.replyAction(selectedReply.reference.messageId)!=="ready")) {
      this.update({replySelection:null, replyNotice:"stale"}); return;
    }
    // Desk preflight: retain drafts and pending questions; Core still owns run admission.
    if (!answer && this.view.runtimeBlocked) { this.update({ error: "ws.runtimeAccess.runBlocked" }); return; }
    const selectedAgent = workspace.agents.find(row => row.agentId === workspace.selectedAgentId);
    const needsConnection = agentRequiresWorkspaceConnection(selectedAgent) || !this.supportsNativeZeroConnection();
    if (!workspace.connections.defaultConnectionId && needsConnection) { this.update({ error: this.syntheticOnly ? "ws.notice.syntheticRequired" : "ws.notice.connectionRequired" }); return; }
    const recovery = this.supportsChatRecovery() ? workspace.conversation.recoveryQuestion : null;
    const fresh = !resume && !answer && this.supportsChatRecovery()
      && this.freshTaskScopes.get(key) === workspace.conversation.sessionId;
    const question = workspace.conversation.pendingQuestion ?? (answer && recovery?.reason === "tool_problem" ? recovery : null);
    if (answer && (this.supportsInteractionLifecycle() || this.supportsQuestionWithdrawal())
      && closedInteractions(workspace.conversation.closedInteractions, undefined, this.supportsQuestionWithdrawal())
      .some(row => row.requestId === answer.questionId)) { this.update({ error: "ws.question.stale" }); return; }
    if (followUpQuestionId && (fresh || !this.supportsQuestionWithdrawal() || !canFollowUpQuestion(workspace.conversation, followUpQuestionId))) {
      this.update({ error: "ws.question.stale" }); return;
    }
    if (!followUpQuestionId && !fresh && question && (!answer || answer.questionId !== question.id)) { this.update({ error: "ws.question.answerRequired" }); return; }
    if (answer && (!question || !this.supportsUserQuestions())) { this.update({ error: "ws.question.unsupported" }); return; }
    const message = answer ? answer.message.trim() : resume ? "/continue" : this.view.draft.trim(); if (!message) return;
    if ((answer || followUpQuestionId) && message === "/continue") { this.update({ error: "ws.question.answerRequired" }); return; }
    resume ||= (!fresh && !followUpQuestionId && message === "/continue") || Boolean(answer);
    if (selectedReply && (fresh || resume || answer || followUpQuestionId || !isReplyBody(message))) {
      this.update({replySelection:null,replyNotice:"stale"}); return;
    }
    if (resume && !answer && recovery && (recovery.canContinue === false || workspaceQuestionDetails(recovery).outcomeUnknown)) {
      this.update({ error: "ws.question.answerRequired" }); return;
    }
    if (resume && connectionRecoveryReason(workspace.conversation)) {
      this.update({ error: "ws.notice.resumeConnection" }); return;
    }
    if (resume && workspace.conversation.resumeAdmission?.allowed === false) {
      this.update({ error: "ws.notice.resumeBudget" }); return;
    }
    const pending: PendingMessage = {
      method: followUpQuestionId ? "workspace.session.follow-up-question" : decision ? "workspace.session.decide" : answer ? "workspace.session.answer" : resume ? "workspace.session.resume" : "workspace.session.send", message, state: "sending",
      ...(answer?.fromDraft || followUpQuestionId ? { fromDraft: true } : {}),
      ...(selectedReply ? {replySession:workspace.conversation.sessionId,replyViewEpoch:this.epoch} : {}),
      ...(followUpQuestionId && workspace.conversation.runId ? { expectedRunId: workspace.conversation.runId } : {}),
      ...(fresh ? { replacedRecoveryIdentity: workspaceRecoveryIdentity(workspace.conversation) } : {}),
      payload: { workspaceId: workspace.workspaceId, expectedGeneration: workspace.resourceGeneration,
        agentId: workspace.selectedAgentId, requestId: this.nonce(), ...(decision ? { decision } : { message }),
        ...(followUpQuestionId ? { questionId: followUpQuestionId } : answer ? { questionId: answer.questionId } : { source: "ui" }),
        ...(fresh ? { startFresh: true } : {}),
        ...(selectedReply ? { replyTo:{sessionId:workspace.conversation.sessionId,epoch:selectedReply.epoch,messageId:selectedReply.reference.messageId},
          expectedConversationRevision:workspace.conversation.revision } : {}) } };
    // A normal send archives the old task in Core; suppress its resume card so clear/new work is not forced back.
    if (!resume && !answer && !fresh && !followUpQuestionId) {
      const identity = workspaceRecoveryIdentity(workspace.conversation);
      if (identity) { this.dismissedRecovery.set(key, identity); }
    }
    const timingScope = waitScope(workspace), requestId = String(pending.payload.requestId);
    const { runId, revision, runtimeStages, messageTimings } = workspace.conversation;
    this.waitClock.begin(timingScope, requestId, [...(runtimeStages ?? []).map(row => row.attemptId),
      ...(messageTimings ?? []).map(row => row.attemptId)], { runId, revision });
    this.optimisticMessage = !resume && !answer ? { scope: timingScope, requestId, historyStart: workspace.conversation.history.length, text: message } : null;
    this.previewRequest = { key, epoch: this.epoch, requestId, painted: false }; this.setPreview(null);
    if (this.supportsLiveTrace()) {
      this.liveTraceOwner = { key, epoch: this.epoch, requestId };
      this.setLiveTrace(null);
    }
    if (!resume && !answer && !fresh && !followUpQuestionId) this.update({ dismissedRecoveryIdentity: workspaceRecoveryIdentity(workspace.conversation) ?? this.view.dismissedRecoveryIdentity });
    await this.dispatchMessage(key, pending, timingScope, requestId);
  }

  private async dispatchMessage(key: string, pending: PendingMessage, timingScope: ReturnType<typeof waitScope>, requestId: string): Promise<void> {
    this.pending.set(key, pending); this.update({ sending: true, pendingUnknown: false, error: "", ...(pending.replySession ? {replySelection:null,replyNotice:null} : {}) });
    try {
      const accepted = await this.rpc.request<{ runId?: string; duplicate?: boolean }>(pending.method, pending.payload);
      if (pending.replySession && (typeof accepted?.runId!=="string" || !accepted.runId || accepted.runId.length>128 || typeof accepted.duplicate!=="boolean")) throw new WorkspaceRpcWaitError(pending.method);
      if (pending.method === "workspace.session.decide" && (typeof accepted?.runId !== "string" || !accepted.runId)
        || pending.expectedRunId && accepted?.runId !== pending.expectedRunId) throw new WorkspaceRpcWaitError(pending.method);
      this.waitClock.accept(timingScope, requestId, accepted?.runId); this.notifyWait();
      this.recordLiveTraceRun(requestId, accepted?.runId);
      const preview = this.previewRequest;
      if (preview && preview.requestId === requestId && accepted?.runId) {
        if (preview.runId && preview.runId !== accepted.runId) this.clearPreview();
        else preview.runId = accepted.runId;
      }
      if (this.pending.get(key) !== pending) return; this.pending.delete(key);
      const freshAccepted = this.acceptFreshTask(key, pending);
      if ((pending.fromDraft || pending.method === "workspace.session.send" || pending.method === "workspace.session.resume") && (!pending.replySession || this.key()!==key || this.view.workspace?.conversation.sessionId===pending.replySession) && this.drafts.get(key)?.trim() === pending.message) this.drafts.set(key, "");
      // A→B→A may return to the exact same pending nonce. Settle its status without applying any
      // stale transcript; refresh starts a new read using the current view's epoch.
      if (this.key() === key) { this.update({ ...freshAccepted, sending: false, pendingUnknown: false, draft: this.drafts.get(key) ?? "" }); await this.refresh(); }
    } catch (error) {
      if (this.pending.get(key) !== pending) return;
      if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "number") {
        this.pending.delete(key); // explicit server refusal, not a transport-unknown mutation
        this.waitClock.refuse(timingScope, requestId); this.notifyWait();
        if (this.key() === key) this.update({ sending: false, pendingUnknown: false, ...workspaceErrorState(error), ...this.replyRejected(pending) });
        return;
      }
      this.waitClock.unknown(timingScope, requestId); this.notifyWait();
      const unknown: PendingMessage = { ...pending, state: "unknown" }; this.pending.set(key, unknown);
      if (this.key() === key) this.update({ sending: false, pendingUnknown: true, error: "",
        syncNotice: "ws.notice.acceptancePending" });
      if (error instanceof WorkspaceRpcWaitError) await this.checkReceipt(key, unknown);
    }
  }
  supportsConnectionResume(): boolean { return this.rpc.supportsCapability?.("workspace.connection-resume.v1") === true; }

  async resumeWithConnection(snapshot: WorkspaceDevSnapshot, scope: ConnectionProbeScope): Promise<void> {
    const workspace = this.view.workspace;
    const recovery = connectionRecoveryRun(workspace?.conversation);
    const target = scope && connectionProbeScope(workspace, scope.connectionId);
    const key = this.key(workspace);
    if (!workspace || !recovery || !target || !this.supportsConnectionResume() || this.view.loading
      || this.view.freshTask || this.view.runtimeChanging || this.view.runtimeBlocked || this.pending.has(key)
      || this.key(snapshot) !== key || snapshot.conversation.sessionId !== workspace.conversation.sessionId
      || snapshot.conversation.revision !== workspace.conversation.revision
      || snapshot.conversation.runId !== recovery.runId || connectionProbeKey(target) !== connectionProbeKey(scope)) {
      throw new WorkspaceViewError("ws.notice.scopeChanged");
    }
    const requestId = this.nonce();
    const pending: PendingMessage = {
      method: "workspace.session.resumeWithConnection", message: "", state: "sending", expectedRunId: recovery.runId,
      payload: { workspaceId: workspace.workspaceId, expectedGeneration: workspace.resourceGeneration,
        agentId: workspace.selectedAgentId, runId: recovery.runId, expectedConversationRevision: workspace.conversation.revision,
        requestId, connectionId: scope.connectionId, expectedRevision: scope.revision, expectedConnectionRevision: scope.connectionRevision,
        expectedCredentialGeneration: scope.credentialGeneration, approved: true },
    };
    const timingScope = waitScope(workspace);
    const { runId, revision, runtimeStages, messageTimings } = workspace.conversation;
    this.waitClock.begin(timingScope, requestId, [...(runtimeStages ?? []).map(row => row.attemptId),
      ...(messageTimings ?? []).map(row => row.attemptId)], { runId, revision });
    if (this.supportsLiveTrace()) {
      this.liveTraceOwner = { key, epoch: this.epoch, requestId };
      this.setLiveTrace(null);
    }
    await this.dispatchMessage(key, pending, timingScope, requestId);
  }
  async verifyPending(): Promise<void> {
    const key = this.key(), pending = this.pending.get(key);
    if (this.nativeResets.get(key)?.state === "unknown") { await this.refresh(); return; }
    if (pending?.state === "unknown") await this.checkReceipt(key, pending);
  }
  private async checkReceipt(key: string, pending: PendingMessage): Promise<void> {
    const { workspaceId, expectedGeneration, agentId, requestId } = pending.payload;
    try {
      const receipt = await this.rpc.request<{ workspaceId: string; agentId: string; resourceGeneration: string; requestId: string; state: string; runId: string | null; reason: string | null }>(
        "workspace.session.receipt", { workspaceId, expectedGeneration, agentId, requestId });
      if (this.pending.get(key) !== pending) return;
      if (receipt.workspaceId !== workspaceId || receipt.agentId !== agentId || receipt.resourceGeneration !== expectedGeneration || receipt.requestId !== requestId
        || !["accepted", "rejected", "unknown"].includes(receipt.state)
        || (receipt.state === "accepted" && (!receipt.runId || pending.replySession && (typeof receipt.runId!=="string" || receipt.runId.length>128 || receipt.reason !== "reply_to") || pending.expectedRunId
          && (receipt.runId !== pending.expectedRunId || receipt.reason !== (pending.method === "workspace.session.follow-up-question" ? "question_follow_up" : "connection_switched"))))) throw new WorkspaceViewError("ws.notice.invalidReceipt");
      if (receipt.state === "unknown") {
        if (this.key() === key) this.update({ syncNotice: "ws.notice.receiptPending" }); return;
      }
      this.pending.delete(key);
      if (receipt.state === "accepted") this.recordLiveTraceRun(requestId, receipt.runId);
      const freshAccepted = receipt.state === "accepted" ? this.acceptFreshTask(key, pending) : {};
      const w = this.view.workspace;
      if (w && this.key() === key) { const scope = waitScope(w); if (receipt.state === "accepted") this.waitClock.accept(scope, String(requestId), receipt.runId!); else this.waitClock.refuse(scope, String(requestId)); this.notifyWait(); }
      if (receipt.state === "accepted" && (pending.fromDraft || pending.method === "workspace.session.send" || pending.method === "workspace.session.resume") && (!pending.replySession || this.key()!==key || this.view.workspace?.conversation.sessionId===pending.replySession) && this.drafts.get(key)?.trim() === pending.message) this.drafts.set(key, "");
      if (this.key() === key) {
        this.update({ ...freshAccepted, sending: false, pendingUnknown: false, draft: this.drafts.get(key) ?? "", error: "", syncNotice: "" });
        await this.refresh();
        if (receipt.state === "rejected" && this.key() === key) this.update({ error: "ws.notice.requestRejected", ...this.replyRejected(pending) });
      }
    } catch (error) {
      if (this.key() === key && this.pending.get(key) === pending) this.update({ ...(error instanceof WorkspaceRpcWaitError ? { error: "", errorTechnicalDetail: "" } : workspaceErrorState(error)),
        syncNotice: "ws.notice.receiptUnavailable" });
    }
  }
  async respond(card: WorkspaceDevApproval, approved: boolean, draft?: ColleagueCreateDraft): Promise<void> {
    const workspace = this.view.workspace;
    if (!workspace || card.workspaceId !== workspace.workspaceId || card.agentId !== workspace.selectedAgentId
      || card.resourceGeneration !== workspace.resourceGeneration) return;
    const current = workspace.approvals.find(item => item.id === card.id);
    if (!current) return;
    if (this.supportsInteractionLifecycle() && (approvalExpired(current)
      || closedInteractions(workspace.conversation.closedInteractions).some(row => row.requestId === card.id))) {
      await this.refresh();
      return;
    }
    const decisionKey = JSON.stringify([card.workspaceId, card.resourceGeneration, card.id]);
    if (this.approvalDecisions.has(decisionKey)) return;
    this.approvalDecisions.add(decisionKey);
    const epoch = this.epoch;
    try { await this.rpc.request("workspace.approval.respond", { workspaceId: card.workspaceId, expectedGeneration: card.resourceGeneration, approvalId: card.id, approved,
      ...(approved && (card.kind === undefined || card.kind === "agent_create") && draft ? { draft } : {}) });
      if (epoch === this.epoch) await this.refresh();
    } catch (error) {
      if (epoch !== this.epoch) return;
      if (error instanceof WorkspaceRpcWaitError) { this.update({ syncNotice: "ws.notice.approvalPending" }); await this.refresh(); }
      else this.update({ ...workspaceErrorState(error) });
    } finally { this.approvalDecisions.delete(decisionKey); }
  }
  async cancel(): Promise<void> {
    this.clearPreview();
    const workspace = this.view.workspace; if (!workspace?.conversation.runId) return; const epoch = this.epoch;
    try { await this.rpc.request("workspace.session.cancel", { workspaceId: workspace.workspaceId, expectedGeneration: workspace.resourceGeneration,
      agentId: workspace.selectedAgentId, runId: workspace.conversation.runId }); if (epoch === this.epoch) await this.refresh();
    } catch (error) {
      if (epoch !== this.epoch) return;
      if (error instanceof WorkspaceRpcWaitError) { this.update({ syncNotice: "ws.notice.cancelPending" }); await this.refresh(); }
      else this.update({ ...workspaceErrorState(error) });
    }
  }
}
