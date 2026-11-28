// Hara Desktop — Tauri shell over `hara serve` (WS JSON-RPC). The left module dock switches
// open-core work surfaces; people may hide/reorder entries while recovery/settings stays fixed.
// Places never share an active session. Groups performs explicit, profile-pinned organization Desk
// reads; versioned deliverables stay isolated behind the Artifact runtime even when their user-facing
// entry lives inside the conversational Workbench.
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import CommandLineDiagnostics from "./CommandLineDiagnostics";
import ColleagueManagePanel from "./ColleagueManagePanel";
import ColleagueScheduleCard from "./ColleagueScheduleCard";
import { parseColleagueScheduleRequest, type ColleagueScheduleDraft } from "./colleague-schedule.js";
import { SettingsNavigation, type SettingsSection } from "./SettingsNavigation";
import type { CommandLineHaraStatus } from "./command-line-status";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import type { Update } from "@tauri-apps/plugin-updater";
import {
  HaraClient,
  supportsNativePresentationWorkspace,
  supportsExternalUserQuestions,
  supportsExternalDelegatedInteractions,
  supportsAgentDelegatedInteractions,
  supportsTaskApprovals,
  type Discovery,
  type ApprovalMode,
  type SessionInfo,
  type ServerEvent,
  type PluginInfo,
  type SkillInfo,
  type PanelSpec,
  type ProjectPanel,
  type AutomationListResult,
  type CtxInfo,
  type ProviderSettingsState,
  type ProviderConnection,
  type TaskLifecycleEvent,
  type ArtifactDetails,
  type ArtifactExportReceipt,
  type ArtifactKind,
  type ArtifactRevision,
  type ArtifactSummary,
  type ArtifactValidationReport,
  type PresentationArtifactDetails,
  type PresentationExportFormat,
  type PresentationProject,
  type ClientHistoryMessage,
  type EffectiveAttachmentCapabilities,
  type ModelCatalogEntry,
  type SessionAttachmentIntent,
  type SessionSubmitMode,
  type DeskConnection,
  type DeskCompleteTaskInput,
  type DeskCreateTaskInput,
  type DeskTaskMutationResult,
  type DeskTaskState,
  type DeskTransitionTaskInput,
  type OrganizationConnection,
  type OrganizationConnectionsState,
  type AgentCatalog,
  type AgentInfo,
  type SpaceDirectory,
  type ExternalSessionInfo,
  type ExternalSessionReadResult,
  type ExternalRuntimeAgentKind,
  type ExternalRuntimeLaunchOptions,
  type ExternalSessionSourceId,
  type ExternalSessionSourceInfo,
  type ExternalTerminalEvent,
  type ExternalTerminalStreamConnection,
  type ExternalTerminalStreamMode,
  type ExternalTerminalSnapshot,
  type ExternalUserQuestionReply,
  type ExternalDelegatedApprovalReply,
  type TaskApprovalState,
} from "./client";
import TaskApprovalStatus from "./TaskApprovalStatus";
import {
  approvalDockMode, createTaskApprovalRevisionClock, offeredTaskApproval,
  projectTaskApprovalState, projectTaskApprovalReceipt, restoreTaskApprovalStates, taskApprovalStateForSession, terminalTaskApprovalState, validTaskApprovalState,
} from "./task-approval-state";
import { restoreSessionApprovals } from "./approval-restoration";
import { externalSessionSourceGroups } from "./external-session-presentation";
import DelegatedInteractionCards from "./DelegatedInteractionCards";
import {
  createDelegatedApprovalSubmission, externalInteractionInConversation, externalInteractionReplyAllowed, interruptDelegatedApprovals,
  readableDelegatedApproval, receiveDelegatedApproval, resolveDelegatedApproval, restoreDelegatedApprovals,
  type DelegatedApprovalState,
} from "./external-interaction-state";
import {
  externalQuestionPending, interruptExternalQuestions, receiveExternalQuestion,
  resolveExternalQuestion, restoreExternalQuestions, type ExternalQuestionState,
} from "./external-question-state";
import { detectLegacyLocale as detectLocale, saveLocale, makeT, type Key, type LegacyLocale as Locale } from "./i18n";
import {
  THEME_PREFERENCES,
  applyThemePreference,
  bindThemePreference,
  loadThemePreference,
  saveThemePreference,
  type ThemePreference,
} from "./theme";
import { isImeCompositionKey } from "./ime";
import { classifyEngineVersion } from "./engine-version.js";
import { applyDesktopUpdateHandoff } from "./desktop-update.js";
import { checkDesktopUpdate, desktopUpdaterErrorText } from "./desktop-updater";
import { useDesktopUpdateMenu, useDesktopVersion } from "./desktop-update-session";
import { RemoteCommandRetryTracker, type RemoteCommandMethod } from "./remote-command-retry";
import {
  isAssistantWorkspace as isAssistantCwd,
  createdSessionListItem,
  keepCreatedSessionVisible,
  sessionActivationAllowed,
  sessionPlace,
  type SessionPlace,
  type SessionPlaceInput,
} from "./session-place";
import {
  persistProjectListState,
  projectGroups,
  projectListStateForSpace,
  setProjectVisible,
  type ProjectListState,
} from "./project-list";
import {
  WorkStarter,
  type WorkStarterSubmission,
} from "./WorkStarter";
import type { PresentationTemplate } from "./OfficeHome";
import type {
  AutomationRun,
  AutomationViewId,
} from "./Automations";
import { AUTOMATION_COPY_EN } from "./automation-copy-en";
import {
  SettingsBadge,
  SettingsCard,
  SettingsItem,
  SettingsNotice,
  SettingsPage,
} from "./SettingsUI";
import { ComputerUseSettings } from "./ComputerUseSettings";
import { CodingExecutorSettings } from "./CodingExecutorSettings";
import { DecisionGuardSettings } from "./DecisionGuardSettings";
import { stopRetiredWechatScene } from "./retired-wechat-scene";
import {
  AppRail,
  type AppPlace,
  type AppRailItem,
} from "./AppRail";
import { ModuleDockSettings } from "./ModuleDockSettings";
import type {
  GroupsCopy,
  GroupsDirectoryState,
} from "./Groups";
import {
  groupsReducer,
  initialGroupsState,
} from "./groups-state";
import {
  CORE_NAVIGATION_CONTRIBUTIONS,
  NAVIGATION_PREFERENCES_KEY,
  availableNavigation,
  initialAppPlace,
  moveNavigation,
  navigationIsVisible,
  parseNavigationPreferences,
  resetNavigationPreferences,
  pluginNavigationContributionId,
  pluginNavigationContributions,
  visibleNavigation,
  withNavigationVisibility,
  type NavigationContribution,
  type PluginNavigationContribution,
  type NavigationPreferences,
} from "./navigation";
import {
  ConversationTimeline,
  type ApprovalVerdict,
  type ConversationItem,
} from "./ConversationTimeline";
import {
  EXECUTION_VIEW_MODES,
  EXECUTION_VIEW_PREFERENCE_KEY,
  parseExecutionViewMode,
  type ExecutionViewMode,
} from "./execution-view";
import {
  persistedUserTurnsFrom,
  reconcileTerminalReply,
  resolveOptimisticUser,
  restoreAuthoritativeConversation,
} from "./conversation-state";
import {
  appendComposerAttachments,
  composerAttachment,
  composerAttachmentIssue,
  composerCanSend,
  emptyComposerDraft,
  maxImageAttachmentBytes,
  type ComposerAttachment,
  type ComposerDraft,
} from "./composer-state";
import {
  activateExtensionTab,
  activeExtensionTab,
  activeExtensionTabForContext,
  artifactExtensionTabId,
  classifyPanelSurface,
  closeExtensionTab,
  emptyExtensionDockState,
  extensionContextKey,
  extensionItemContextKey,
  extensionTabsForContext,
  localWebPreviewUrl,
  messageWithActiveWorkObject,
  nativePresentationRevisionFromTurn,
  publicPanelOrigin,
  presentationBrowserTabId,
  reviewTabId,
  updateExtensionTab,
  upsertExtensionTab,
  webPreviewTabId,
  workbenchToolTabId,
  type ArtifactExtension,
  type ExtensionContext,
  type ExtensionDockItem,
  type ExtensionDockMode,
  type ExtensionDockState,
  type ExtensionSurfaceKind,
  type LegacyPanelExtension,
  type PresentationBrowserExtension,
  type ReviewExtension,
  type SessionExtensionOwner,
  type WebPreviewExtension,
  type WorkbenchToolExtension,
  type WorkbenchToolKind,
  type ExtensionDockAddKind,
} from "./extension-dock-state";
import { isInternalUserText, userVisibleText } from "./user-visible-text";
import {
  modelConnectionFailureKind,
  type ModelConnectionFailureState,
  rpcTurnFailureMessage,
  turnFailureMessage,
  updateModelConnectionFailureState,
} from "./turn-failure";
import {
  loadPresentationSurface,
  presentationErrorKey,
} from "./presentation-surface";
import {
  IconArchive,
  IconArrowUpRight,
  IconBack,
  IconChat,
  IconChevronDown,
  IconClose,
  IconCog,
  IconDocument,
  IconEdit,
  IconFolder,
  IconFork,
  IconImage,
  IconPlus,
  IconRefresh,
  IconStar,
  IconTrash,
  IconUsers,
} from "./icons";
import { AssistantMessage } from "./AssistantMessage";
import { EngineRestartBlocker } from "./EngineRestartBlocker";
import { collectEngineBlockingTasks } from "./engine-restart-blocker";
import HaraLogo from "./mark";
import {
  restoredTaskLifecycle,
  taskLifecycleIsNewer,
  taskStateIsLive,
  terminalTaskLifecycleFallback,
  terminalTaskState,
  terminalTurnIsCurrent,
  type ResumedTaskSnapshot,
} from "./task-lifecycle";
import AgentPicker from "./AgentPicker";
import ConversationCodingConnection from "./ConversationCodingConnection";
import ModelConnectionRecovery from "./ModelConnectionRecovery";
import { conversationHasNativeImages, connectionCanCopyNativeImages } from "./model-connection-recovery";
import { AgentPortrait } from "./AgentPortrait";
import AgentProfileEditor from "./AgentProfileEditor";
import { agentRuntimeSelection } from "./agent-runtime-selection";
import { AgentContact } from "./AgentContact";
import AgentInboxList from "./AgentInboxList";
import NewConversationMenu from "./NewConversationMenu";
import { agentCreationDraft, openGuidedAgentCreation, reusableAgentCreationConversation, supportsGuidedAgentCreation } from "./guided-agent-creation";
import { ComposerInputRow } from "./ComposerInputRow";
import HireAgentDialog, { type HireAgentInput } from "./HireAgentDialog";
import type { AgentBlueprint } from "./talent-blueprint";
import SpaceSwitcher from "./SpaceSwitcher";
import { organizationConnectionSpaceId, sessionSpaceAvailability, sessionSpaceId } from "./space-directory";
import {
  companyAccessRecoveryMessage,
  companySpaceNeedsReenrollment,
  unavailableCompanySpaceMessage,
} from "./organization-access";
import { agentDisplayName, agentPublicTitle } from "./agent-visual";
import {
  canonicalAgentRoster,
  hiredAgentCount,
  isRootAgent,
  latestAgentSession,
  mainAgentRef,
} from "./agent-session";
import {
  agentInboxEntries,
  filterInboxSessions,
  inboxSessionsForAgent,
  inboxMessagePreview,
  isWorkbenchConversation,
  sortInboxSessions,
  visibleExternalSessions,
  type WorkbenchInboxMode,
  type WorkbenchInboxTarget,
} from "./workbench-inbox";
import ExternalSessionCenter, {
  type ExternalSessionActivity,
  type ExternalSessionApproval,
} from "./ExternalSessionCenter";
import bundledEngineVersionText from "../src-tauri/binaries/SIDECAR_VERSION?raw";
import "./App.css";
import "./ConversationWorkspace.css";
import "./SoftDarkShell.css";
import "./WorkspaceCollaboration.css";

type SecuritySettingsAnchor = "settings-computer-use" | "settings-jev-api-key";

const externalSourceMark = (sourceId: ExternalSessionSourceId): string => (
  sourceId === "runtime" ? "HR" : sourceId === "codex" ? "CX" : sourceId === "opencode" ? "OC" : "CL"
);

const loadGroups = () => import("./Groups");
const loadWorkspaceCollaboration = () => import("./WorkspaceCollaboration");
const WorkspaceCollaboration = lazy(loadWorkspaceCollaboration);
const loadAutomations = () => import("./Automations");
const loadExtensionDock = () => import("./ExtensionDock");
const loadWorkbenchToolSurface = () => import("./WorkbenchToolSurface");
const loadAgentCollaborationSurface = () => import("./AgentCollaborationSurface");
const loadTalentMarket = () => import("./TalentMarket");
const loadOfficeHome = () => import("./OfficeHome").then((module) => ({
  default: module.OfficeHome,
}));
const loadArtifactWorkbench = () => import("./ArtifactWorkbench").then((module) => ({
  default: module.ArtifactWorkbench,
}));
const loadPresentationWorkbench = () => import("./PresentationWorkbench");
const loadEmbeddedBrowserSurface = () => import("./EmbeddedBrowserSurface");
const loadCapabilityDirectory = () => import("./CapabilityDirectory").then((module) => ({
  default: module.CapabilityDirectory,
}));
const loadProviderSettings = () => import("./ProviderSettings").then((module) => ({
  default: module.ProviderSettings,
}));
const loadGatewaySettings = () => import("./GatewaySettings").then((module) => ({
  default: module.GatewaySettings,
}));
const loadMailboxSettings = () => import("./MailboxSettings").then((module) => ({ default: module.MailboxSettings }));
const loadLearningCenter = () => import("./LearningCenter").then((module) => ({
  default: module.LearningCenter,
}));
const loadMobilePairingSettings = () => import("./MobilePairingSettings").then((module) => ({
  default: module.MobilePairingSettings,
}));

const GroupsStage = lazy(loadGroups);
const GroupsContextSidebar = lazy(() =>
  loadGroups().then((module) => ({
    default: module.GroupsSidebar,
  })));
const AutomationSidebar = lazy(() =>
  loadAutomations().then((module) => ({
    default: module.AutomationSidebar,
  })));
const AutomationsPage = lazy(() =>
  loadAutomations().then((module) => ({
    default: module.AutomationsPage,
  })));
const ExtensionDock = lazy(loadExtensionDock);
const ExtensionViewLauncher = lazy(() =>
  loadExtensionDock().then((module) => ({
    default: module.ExtensionViewLauncher,
  })));
const WorkbenchToolSurface = lazy(loadWorkbenchToolSurface);
const AgentCollaborationSurface = lazy(loadAgentCollaborationSurface);
const TalentMarket = lazy(loadTalentMarket);
const AgentDetailsDrawer = lazy(() => import("./AgentDetailsDrawer"));
const OfficeHome = lazy(loadOfficeHome);
const ArtifactWorkbench = lazy(loadArtifactWorkbench);
const PresentationWorkbench = lazy(loadPresentationWorkbench);
const EmbeddedBrowserSurface = lazy(loadEmbeddedBrowserSurface);
const CapabilityDirectory = lazy(loadCapabilityDirectory);
const ProviderSettings = lazy(loadProviderSettings);
const GatewaySettings = lazy(loadGatewaySettings);
const MailboxSettings = lazy(loadMailboxSettings);
const LearningCenter = lazy(loadLearningCenter);
const MobilePairingSettings = lazy(loadMobilePairingSettings);

const warmModule = (promise: Promise<unknown>): void => {
  void promise.catch(() => {
    // Preloading is opportunistic. The lazy boundary remains authoritative and surfaces a real
    // module-load failure if the user opens the destination.
  });
};

const preloadSettingsSection = (section: SettingsSection): void => {
  if (section === "providers") {
    warmModule(loadProviderSettings());
  } else if (section === "connections") {
    warmModule(Promise.all([loadGatewaySettings(), loadMailboxSettings()]));
  } else if (section === "learning") {
    warmModule(loadLearningCenter());
  } else if (section === "automations") {
    warmModule(loadAutomations());
  } else if (section === "mobile") {
    warmModule(loadMobilePairingSettings());
  } else if (section === "capabilities") {
    warmModule(loadCapabilityDirectory());
  }
};

const preloadPlace = (place: AppPlace): void => {
  if (place === "auto") {
    warmModule(loadAutomations());
  } else if (place === "groups") {
    warmModule(loadGroups());
  } else if (place === "office") {
    warmModule(Promise.all([loadOfficeHome(), loadArtifactWorkbench(), loadPresentationWorkbench(), loadEmbeddedBrowserSurface(), loadExtensionDock()]));
  }
};

const artifactExtensionFor = (
  details: ArtifactDetails,
  sessionOwner?: SessionExtensionOwner,
): ArtifactExtension => {
  const owner: ArtifactExtension["owner"] = sessionOwner
    ? {
        ...sessionOwner,
        artifactId: details.artifact.artifactId,
        revisionId: details.currentRevision.revisionId,
      }
    : {
        place: "office",
        artifactId: details.artifact.artifactId,
        revisionId: details.currentRevision.revisionId,
      };
  return {
    type: "artifact",
    id: artifactExtensionTabId(details.artifact.artifactId, owner),
    title: details.artifact.title,
    surfaceKind: details.artifact.kind,
    owner,
    // Results open beside the current work context. Maximizing is always an explicit user action.
    mode: "docked",
  };
};

const safeSurfaceTitle = (value: unknown, fallback: string): string => {
  if (typeof value !== "string") return fallback;
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200) || fallback;
};

const safeSurfaceOpaqueId = (value: unknown): value is string =>
  typeof value === "string"
  && value.length >= 4
  && value.length <= 256
  && !/[\u0000-\u001f\u007f]/.test(value);

const isArtifactSurfaceKind = (
  value: unknown,
): value is ArtifactExtension["surfaceKind"] =>
  value === "presentation" || value === "spreadsheet" || value === "document";

const webPreviewExtensionFor = (
  rawUrl: string,
  title: string,
  owner: SessionExtensionOwner,
): WebPreviewExtension | null => {
  const url = localWebPreviewUrl(rawUrl);
  if (!url) return null;
  return {
    type: "web-preview",
    id: webPreviewTabId(owner.sessionId, url.toString()),
    title: safeSurfaceTitle(title, "Web preview"),
    url: url.toString(),
    surfaceKind: "browser",
    owner,
    mode: "docked",
  };
};

const panelExtensionFor = (
  panel: PanelSpec & { plugin: string },
  url: string,
  owner: LegacyPanelExtension["owner"],
): LegacyPanelExtension => ({
  type: "legacy-panel",
  id: `panel:${owner.sessionId}:${panel.plugin}:${panel.id}`,
  title: panel.title,
  plugin: panel.plugin,
  panelId: panel.id,
  url,
  surfaceKind: classifyPanelSurface(panel.plugin, panel.id, panel.title),
  owner,
  mode: "docked",
});

const panelNavigationIcon = (
  plugin: string,
  panel: Pick<PanelSpec, "id" | "title">,
) => {
  const kind = classifyPanelSurface(plugin, panel.id, panel.title);
  if (kind === "presentation" || kind === "spreadsheet" || kind === "document" || kind === "design") {
    return "office" as const;
  }
  if (kind === "browser") return "projects" as const;
  return "tasks" as const;
};

const panelOperationKey = (plugin: string, panelId: string): string =>
  `${plugin.length}:${plugin}:${panelId}`;

const groupsDirectoryProfiles = (
  organizations: OrganizationConnection[],
  deskConnections: DeskConnection[],
) => {
  const deskByProfile = new Map(
    deskConnections.map((connection) => [connection.profileId, connection]),
  );
  return organizations.map((organization) => {
    const desk = deskByProfile.get(organization.id);
    return {
      profileId: organization.id,
      // This is an in-memory partition key, not a credential. Enrollment identity and the CLI's
      // opaque binding epoch ensure a reused organization id cannot inherit an old Desk snapshot.
      revision: JSON.stringify([
        organization.gatewayUrl,
        organization.enrolledAt ?? "",
        organization.accessState,
        desk?.bindingRevision ?? "",
        desk?.configured === true,
        desk?.needsRebind === true,
        desk?.host ?? "",
        desk?.agentId ?? "",
      ]),
    };
  });
};

type Phase = "boot" | "no-server" | "connecting" | "ready" | "lost";
// Module destinations backed by the shell: talk / projects / orchestrate / groups / office / configure.
type Zone = AppPlace;
type PendingDesktopUpdate = {
  update: Update;
  version: string;
  phase: "downloaded" | "installed";
};
type DesktopUpdateProgress = {
  downloaded: number;
  total?: number;
};
type DesktopUpdateStorageStatus = {
  supported: boolean;
  directory: string;
  managedEntries: number;
  managedBytes: number;
  protectedEntries: number;
  removedEntries: number;
  reclaimedBytes: number;
  failedEntries: number;
  scanComplete: boolean;
};
type ClassifiedAttachmentPath = {
  path: string;
  kind: "file" | "directory";
  byteSize?: number;
};
type StagedModelChange = {
  revision: number;
  model: string;
  /** Empty string is the explicit Desktop representation of automatic effort. */
  effort: string;
};
type ModelChangeFlushResult = "none" | "applied" | "deferred" | "failed";

const APPROVAL_MODES: readonly ApprovalMode[] = ["suggest", "auto-edit", "full-auto"];
const parseApprovalMode = (value: string | null): ApprovalMode | "" =>
  APPROVAL_MODES.includes(value as ApprovalMode) ? value as ApprovalMode : "";

const plain = (s: string): string => s.replace(/\[[0-9;]*m/g, "");
const basename = (p: string): string => p.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || p;
const fileExtension = (value: string): string => {
  const name = basename(value);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
};
const NATIVE_PRESENTATION_IMPORT_EXTENSIONS = new Set([".hpres", ".json", ".md", ".markdown"]);
const isNativePresentation = (details: ArtifactDetails): boolean =>
  details.artifact.kind === "presentation" && details.content.extension === ".hpres";
/** Compact "MM-DD HH:mm" (year only when it differs) — locale toLocaleString is too chatty for a sidebar. */
const fmtTime = (iso: string): string => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number): string => String(n).padStart(2, "0");
  const yr = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}-`;
  return `${yr}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const isAutomated = (s: SessionInfo): boolean => s.source === "cron" || s.source === "gateway";
/** gateway idle-rotation forks share an id prefix (`wechat-<chat>-<tag>[-N]`) — fold to one thread */
const forkBase = (id: string): string => id.replace(/-\d+$/, "");
const BUNDLED_ENGINE_VERSION = bundledEngineVersionText.trim();
const SERVER_BUSY = -32002;
const BUSY_SEND_RETRIES = 4;
const MODEL_CHANGE_BUSY_RETRY_DELAYS_MS = [50, 100, 180, 300, 480] as const;
const UPDATE_SNOOZE_KEY = "hara.desktopUpdateSnooze";
const UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1_000;
const ATTACHMENT_FEATURE = "composer.attachments.v1";
const READONLY_HISTORY_FEATURE = "sessions.readonly-history.v1";
const CROSS_PROFILE_FORK_FEATURE = "sessions.cross-profile-fork.v1";
const SPACE_ROUTE_FEATURE = "sessions.space-route.v1";
const AGENT_BLUEPRINT_FEATURE = "agent.blueprint-provenance.v1";

const formatStorageBytes = (bytes: number, locale: Locale): string => {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safeBytes < 1_024) return `${Math.round(safeBytes)} B`;
  const units = ["KB", "MB", "GB", "TB"] as const;
  let value = safeBytes / 1_024;
  let unit: (typeof units)[number] = units[0];
  for (const next of units.slice(1)) {
    if (value < 1_024) break;
    value /= 1_024;
    unit = next;
  }
  return `${new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", {
    maximumFractionDigits: value >= 100 ? 0 : 1,
  }).format(value)} ${unit}`;
};

const desktopUpdateIsSnoozed = (version: string): boolean => {
  try {
    const saved = JSON.parse(localStorage.getItem(UPDATE_SNOOZE_KEY) ?? "{}") as {
      version?: unknown;
      until?: unknown;
    };
    return saved.version === version && typeof saved.until === "number" && saved.until > Date.now();
  } catch {
    return false;
  }
};

const snoozeDesktopUpdate = (version: string): void => {
  localStorage.setItem(
    UPDATE_SNOOZE_KEY,
    JSON.stringify({ version, until: Date.now() + UPDATE_SNOOZE_MS }),
  );
};

const attachmentIssueText = (
  locale: Locale,
  issue: ReturnType<typeof composerAttachmentIssue>,
): string => {
  if (locale === "zh") {
    if (issue === "engine-update-required") return "当前 Hara 引擎太旧，请先更新 Desktop 后再添加附件。";
    if (issue === "image-too-large") return "图片超过 Hara 3.6 MB 附件上限，尚未发送给模型，也不会静默转用 OCR。请压缩或裁剪后重新添加。";
    if (issue === "model-capabilities-loading") return "正在读取当前模型的图片能力，请稍后再发送。";
    if (issue === "image-unsupported") return "当前路由不能读取图片；请配置识图前置模型，或选择原生支持图片的模型。";
    if (issue === "image-unknown") return "当前模型的图片能力尚未验证；自动调度也不保证图片会交给多模态模型。请配置识图前置，或在模型列表中选择已验证支持图片的模型。";
    return "";
  }
  if (issue === "engine-update-required") return "Update Hara Desktop before adding attachments.";
  if (issue === "image-too-large") return "This image exceeds Hara's 3.6 MB attachment limit. It was not sent to the model or silently routed to OCR. Compress or crop it, then attach it again.";
  if (issue === "model-capabilities-loading") return "Loading the selected model's image capability.";
  if (issue === "image-unsupported") return "This route cannot read images. Configure a vision-first model or choose a model with native image input.";
  if (issue === "image-unknown") return "This model's image capability is unverified, and automatic routing does not guarantee a multimodal model. Configure vision-first routing or choose a verified image-capable model.";
  return "";
};

const imageCapabilityText = (
  locale: Locale,
  capabilities: EffectiveAttachmentCapabilities | undefined,
): string => {
  const mode = capabilities?.image.mode;
  if (locale === "zh") {
    if (mode === "native") return "原生读取图片";
    if (mode === "vision-sidecar") return `先由 ${capabilities?.image.viaModel ?? "识图模型"} 识别`;
    if (!mode || mode === "unknown") return "图片能力未验证";
    return "不支持图片";
  }
  if (mode === "native") return "Native image input";
  if (mode === "vision-sidecar") return `Vision-first via ${capabilities?.image.viaModel ?? "configured model"}`;
  if (!mode || mode === "unknown") return "Image capability unverified";
  return "No image input";
};

const thinkingLabel = (locale: Locale, effort: string): string => {
  const labels: Record<string, [string, string]> = {
    off: ["关闭思考", "Thinking off"],
    minimal: ["最少思考", "Minimal reasoning"],
    low: ["低思考", "Low reasoning"],
    medium: ["平衡", "Balanced"],
    high: ["深入", "Deep"],
    max: ["最强", "Maximum"],
    xhigh: ["极深", "Extra deep"],
  };
  return labels[effort]?.[locale === "zh" ? 0 : 1] ?? effort;
};

/** One UUID identifies one logical remote mutation across an uncertain transport retry. */
const createRpcCommandId = (): string => crypto.randomUUID();
const SESSION_DURABLE_COMMAND_FEATURE = "sessions.command-idempotency.durable.v2";
const EXTERNAL_DURABLE_COMMAND_FEATURE = "external.sessions.command-idempotency.durable.v2";

const sessionCommandOutcomeUnknown = (client: HaraClient, error: unknown): boolean => {
  // v1 only deduplicates outcomes that reached its terminal receipt. After a process crash, reusing the
  // UUID against an older engine could repeat a model/tool side effect. Only v2 has the write-ahead fence
  // that makes the visible reconnect Retry safe.
  if (!client.supportsFeature(SESSION_DURABLE_COMMAND_FEATURE)) return false;
  const message = String(error instanceof Error ? error.message : error);
  if (/no model or tool action was started/i.test(message)) return false;
  return !client.connected
    || /^(?:connection closed|not connected)$/i.test(message)
    || /idempotency receipt could not be saved|started before Hara could save its terminal outcome|command with an uncertain outcome/i.test(message);
};

const externalCommandOutcomeUnknown = (client: HaraClient, error: unknown): boolean => {
  const message = String(error instanceof Error ? error.message : error);
  return !client.connected
    || /^(?:connection closed|not connected)$/i.test(message)
    || /idempotency result could not be saved|inspect the provider-native session before retrying/i.test(message);
};

interface QueuedInput {
  id: string;
  text: string;
  /** Immutable, renderer-authored context captured when the user submitted the visible text. */
  wireText?: string;
  attachments?: ComposerAttachment[];
  /** The optimistic transcript entry already exists; a later retry must not duplicate it. */
  recorded?: boolean;
  /** Reused only when the first transport closed before its terminal RPC outcome was observable. */
  commandId?: string;
}

/** Serve persists internal routing wrappers for the model. Render only the user's original text. */
const displayHistoryText = (text: string): string => {
  return userVisibleText(text);
};

const conversationItemsFromHistory = (
  history: ClientHistoryMessage[],
): ConversationItem[] => history.flatMap((message): ConversationItem[] => {
  if (message.role === "user" && isInternalUserText(message.text)) return [];
  return [message.role === "user"
    ? {
        kind: "user",
        text: displayHistoryText(message.text),
        ...(message.attachments?.length ? { attachments: message.attachments } : {}),
      }
    : { kind: "text", text: message.text }];
});

const conversationHistory = (
  history: ClientHistoryMessage[],
): ConversationItem[] =>
  conversationItemsFromHistory(history);

/** The assistant zone: one active desktop conversation + one thread per external origin.
 *  Starting a fresh conversation promotes the previous active one into folded history:
 *  - `current`: latest interactive desktop conversation in the assistant workspace
 *  - `bots`: gateway threads, one per platform+peer (forks folded) — WeChat etc., each its own lane
 *  - `history`: older desktop conversations, folded away until the user opens them */
function assistantZone(sessions: SessionInfo[]): { current: SessionInfo | null; bots: SessionInfo[]; history: SessionInfo[] } {
  const mine = sessions
    .filter((s) => isAssistantCwd(s.cwd) && s.source !== "gateway" && s.source !== "cron")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const folded = new Map<string, SessionInfo>();
  for (const s of sessions.filter((x) => x.source === "gateway")) {
    const key = forkBase(s.id);
    const prev = folded.get(key);
    if (!prev || s.updatedAt > prev.updatedAt) folded.set(key, s);
  }
  const bots = [...folded.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { current: mine[0] ?? null, bots, history: mine.slice(1) };
}

function sessionSpaceErrorKey(
  binding: Pick<SessionInfo, "profileId" | "spaceId">,
  directory: SpaceDirectory | null,
): Key {
  const availability = sessionSpaceAvailability(binding, directory);
  if (availability === "missing") return "sessionMissingSpaceError";
  if (availability === "locked") return "sessionLockedSpaceError";
  if (availability === "access-unavailable") return "sessionUnavailableSpaceError";
  return "sessionOtherSpaceError";
}

export default function App() {
  const clientRef = useRef<HaraClient | null>(null);
  const ensurePresentationWorkspaceRef = useRef<() => Promise<boolean>>(async () => false);
  const connectGenerationRef = useRef(0);
  const bootstrapStartedRef = useRef(false);
  const plannedUpdateRestartRef = useRef(false);
  const [phase, setPhase] = useState<Phase>("boot");
  const [collaborationOpen, setCollaborationOpen] = useState(false);
  const [server, setServer] = useState<{ pid: number; version: string; provider: string; model: string; cwd: string } | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<Record<string, ConversationItem[]>>({});
  const [taskApprovalStates, setTaskApprovalStates] = useState<Record<string, TaskApprovalState>>({});
  const taskApprovalStatesRef = useRef(taskApprovalStates);
  taskApprovalStatesRef.current = taskApprovalStates;
  const [taskApprovalRevisionClock] = useState(createTaskApprovalRevisionClock);
  const [approvalClock, setApprovalClock] = useState(Date.now);
  const approvalClockItems = active ? transcripts[active] : undefined;
  const nextApprovalExpiry = useMemo(() => (approvalClockItems ?? []).reduce((earliest, item) => {
    const expiry = item.kind === "approval" && !item.answered ? Date.parse(item.expiresAt ?? "") : NaN;
    return expiry > approvalClock ? Math.min(earliest, expiry) : earliest;
  }, Infinity), [approvalClockItems, approvalClock]);
  useEffect(() => {
    setApprovalClock(Date.now());
    if (!Number.isFinite(nextApprovalExpiry)) return;
    const timer = window.setTimeout(() => setApprovalClock(Date.now()), Math.max(0, nextApprovalExpiry - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [nextApprovalExpiry]);
  const [readOnlySessions, setReadOnlySessions] = useState<Record<string, { reason: string }>>({});
  const [modelConnectionFailures, setModelConnectionFailures] = useState<ModelConnectionFailureState>({});
  const [providerSettingsConnectionFocus, setProviderSettingsConnectionFocus] = useState<{ profileId: string; request: number }>();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [taskStates, setTaskStates] = useState<Record<string, TaskLifecycleEvent>>({});
  const transcriptsRef = useRef(transcripts);
  const pendingToolOutputRef = useRef<Record<string, { text: string; lines: number; timer: number }>>({});
  const readOnlySessionsRef = useRef(readOnlySessions);
  const busyRef = useRef(busy);
  const taskStatesRef = useRef(taskStates);
  const activeTurnsRef = useRef<Record<string, string>>({});
  const presentationSurfaceTurnsRef = useRef<Record<string, {
    startedAt: number;
    surfaceOffered: boolean;
    baselineRevisionIds: ReadonlySet<string>;
  }>>({});
  const handleEventRef = useRef<(event: ServerEvent) => void>(() => {});
  const pendingSendDispatchesRef = useRef<Record<string, {
    pendingId: string;
    commandId?: string;
    turnId?: string;
    completed?: boolean;
    failureNotified?: boolean;
  }>>({});
  const attachedSessionsRef = useRef(new Set<string>());
  transcriptsRef.current = transcripts;
  readOnlySessionsRef.current = readOnlySessions;
  busyRef.current = busy;
  taskStatesRef.current = taskStates;
  const setSessionBusy = useCallback((sessionId: string, value: boolean) => {
    const next = { ...busyRef.current, [sessionId]: value };
    busyRef.current = next;
    setBusy(next);
  }, []);
  const setSessionReadOnly = useCallback((
    sessionId: string,
    state: { reason: string } | null,
  ) => {
    const { [sessionId]: _previous, ...rest } = readOnlySessionsRef.current;
    const next = state ? { ...rest, [sessionId]: state } : rest;
    readOnlySessionsRef.current = next;
    setReadOnlySessions(next);
  }, []);
  const [composerDrafts, setComposerDrafts] = useState<Record<string, ComposerDraft>>({});
  const [pendingColleagueSchedule, setPendingColleagueSchedule] = useState<{
    sessionId: string; agentRef: string; draft: ColleagueScheduleDraft;
  } | null>(null);
  const [colleagueScheduleBusy, setColleagueScheduleBusy] = useState(false);
  const [colleagueScheduleError, setColleagueScheduleError] = useState("");
  const [colleagueScheduleNotice, setColleagueScheduleNotice] = useState<{ sessionId: string; name: string } | null>(null);
  const activeDraft = active
    ? composerDrafts[active] ?? emptyComposerDraft()
    : emptyComposerDraft();
  const input = activeDraft.text;
  const pendingAttachments = activeDraft.attachments;
  const updateComposerDraft = useCallback((
    sessionId: string,
    update: (draft: ComposerDraft) => ComposerDraft,
  ) => {
    setComposerDrafts((drafts) => ({
      ...drafts,
      [sessionId]: update(drafts[sessionId] ?? emptyComposerDraft()),
    }));
  }, []);
  const setInput = (
    value: string | ((current: string) => string),
  ) => {
    if (!active) return;
    updateComposerDraft(active, (draft) => ({
      ...draft,
      text: typeof value === "function" ? value(draft.text) : value,
    }));
  };
  const [modelInfo, setModelInfo] = useState<{
    models: string[];
    entries?: ModelCatalogEntry[];
    current: string;
    defaultModel?: string;
    currentAvailable?: boolean;
    recommendedModel?: string;
    profileId?: string;
    defaultReasoningEffort?: string | null;
    effort: string | null;
    effortLevels: string[];
    attachmentCapabilities?: EffectiveAttachmentCapabilities;
  } | null>(null);
  const [modelInfoScope, setModelInfoScope] = useState<string | null>(null);
  const [agentCatalog, setAgentCatalog] = useState<AgentCatalog | null>(null);
  const [profileAgentRef, setProfileAgentRef] = useState<string | null>(null);
  const [detailsAgentRef, setDetailsAgentRef] = useState<string | null>(null);
  const [contactDirectoryOpen, setContactDirectoryOpen] = useState(false);
  const [profileAgentSaving, setProfileAgentSaving] = useState(false);
  const [profileAgentError, setProfileAgentError] = useState("");
  const profileAgentRefLive = useRef(profileAgentRef);
  profileAgentRefLive.current = profileAgentRef;
  const runtimeSaveInFlightRef = useRef(false);
  const [hireAgentOpen, setHireAgentOpen] = useState(false);
  const [hireAgentSaving, setHireAgentSaving] = useState(false);
  const [hireAgentError, setHireAgentError] = useState("");
  const [talentMarketOpen, setTalentMarketOpen] = useState(false);
  const [hireAgentBlueprint, setHireAgentBlueprint] = useState<AgentBlueprint | null>(null);
  const agentCatalogRequestRef = useRef(0);
  const refreshAgentCatalog = useCallback(async (opts?: { sessionId?: string; cwd?: string }) => {
    const client = clientRef.current;
    if (!client) return null;
    const requestId = ++agentCatalogRequestRef.current;
    const next = await client.listAgents(opts);
    if (requestId !== agentCatalogRequestRef.current || clientRef.current !== client) return next;
    setAgentCatalog(next);
    return next;
  }, []);
  const openAgentProfile = useCallback((agentRef: string) => {
    setDetailsAgentRef(null);
    setProfileAgentError("");
    setProfileAgentRef(agentRef);
  }, []);
  const openAgentDetails = useCallback((agentRef: string) => {
    setDetailsAgentRef(agentRef);
  }, []);
  const openTalentMarket = useCallback(() => {
    setHireAgentError("");
    setHireAgentBlueprint(null);
    setTalentMarketOpen(true);
    warmModule(loadTalentMarket());
  }, []);
  const openCustomRecruitment = useCallback(() => {
    setHireAgentError("");
    setHireAgentBlueprint(null);
    setHireAgentOpen(true);
  }, []);
  const [spaceDirectory, setSpaceDirectory] = useState<SpaceDirectory | null>(null);
  const spaceDirectoryRef = useRef<SpaceDirectory | null>(null);
  const spaceDirectoryRequestRef = useRef(0);
  const spaceSwitchRequestRef = useRef(0);
  const spaceSwitchInFlightRef = useRef(false);
  const switchSpaceRef = useRef<(
    spaceId: string,
    options?: { force?: boolean; activeDirectory?: SpaceDirectory },
  ) => Promise<boolean>>(async () => false);
  const [spaceSwitching, setSpaceSwitching] = useState(false);
  const refreshSpaceDirectory = useCallback(async (cwd?: string) => {
    const client = clientRef.current;
    if (!client) return null;
    const requestId = ++spaceDirectoryRequestRef.current;
    const next = await client.listSpaces(cwd);
    if (requestId !== spaceDirectoryRequestRef.current || clientRef.current !== client) return next;
    spaceDirectoryRef.current = next;
    setSpaceDirectory(next);
    return next;
  }, []);
  const [organizationRoutes, setOrganizationRoutes] = useState<OrganizationConnectionsState | null>(null);
  const organizationRoutesRequestRef = useRef(0);
  const refreshOrganizationRoutes = useCallback(async (cwd?: string) => {
    const client = clientRef.current;
    if (!client) return null;
    const requestId = ++organizationRoutesRequestRef.current;
    const next = await client.listOrganizationConnections(cwd);
    if (requestId !== organizationRoutesRequestRef.current || clientRef.current !== client) return next;
    setOrganizationRoutes(next);
    return next;
  }, []);
  const [providerRoutes, setProviderRoutes] = useState<ProviderSettingsState | null>(null);
  const providerRoutesRequestRef = useRef(0);
  const modelConnectionTransferRef = useRef(false);
  const [modelConnectionTransferPending, setModelConnectionTransferPending] = useState(false);
  const refreshProviderRoutes = useCallback(async (cwd?: string) => {
    const client = clientRef.current;
    if (!client) return null;
    const requestId = ++providerRoutesRequestRef.current;
    const next = await client.listProviderSettings(cwd);
    if (requestId !== providerRoutesRequestRef.current || clientRef.current !== client) return next;
    setProviderRoutes(next);
    return next;
  }, []);
  const [sessEffort, setSessEffort] = useState<Record<string, string>>({});
  const [stagedModelChanges, setStagedModelChanges] = useState<Record<string, StagedModelChange>>({});
  const stagedModelChangesRef = useRef<Record<string, StagedModelChange>>({});
  const stagedModelChangeSequenceRef = useRef(0);
  const stagedModelChangeFlushesRef = useRef<Record<string, Promise<ModelChangeFlushResult>>>({});
  const stageModelChange = useCallback((sessionId: string, model: string, effort: string) => {
    const change: StagedModelChange = {
      revision: ++stagedModelChangeSequenceRef.current,
      model,
      effort,
    };
    const next = { ...stagedModelChangesRef.current, [sessionId]: change };
    stagedModelChangesRef.current = next;
    setStagedModelChanges(next);
    return change;
  }, []);
  const clearStagedModelChange = useCallback((sessionId: string, revision?: number) => {
    const current = stagedModelChangesRef.current[sessionId];
    if (!current || (revision !== undefined && current.revision !== revision)) return;
    const { [sessionId]: _removed, ...rest } = stagedModelChangesRef.current;
    stagedModelChangesRef.current = rest;
    setStagedModelChanges(rest);
  }, []);
  const clearStagedModelChanges = useCallback(() => {
    stagedModelChangesRef.current = {};
    stagedModelChangeFlushesRef.current = {};
    setStagedModelChanges({});
  }, []);
  const modelInfoRequestRef = useRef(0);
  const refreshModelInfo = useCallback(async (opts?: { sessionId?: string; cwd?: string }) => {
    const client = clientRef.current;
    if (!client) return null;
    const requestId = ++modelInfoRequestRef.current;
    const info = await client.listModels(opts);
    if (requestId !== modelInfoRequestRef.current) return info;
    setModelInfo(info);
    setModelInfoScope(opts?.sessionId ?? null);
    if (opts?.sessionId && info) {
      setSessEffort((current) => ({ ...current, [opts.sessionId!]: info.effort ?? "" }));
    }
    return info;
  }, []);
  const [defaultApproval, setDefaultApproval] = useState<ApprovalMode | "">(() =>
    parseApprovalMode(localStorage.getItem("hara.approval")));
  const [executionViewMode, setExecutionViewMode] = useState<ExecutionViewMode>(() =>
    parseExecutionViewMode(localStorage.getItem(EXECUTION_VIEW_PREFERENCE_KEY)));
  const [err, setErr] = useState("");
  const [navigationPreferences, setNavigationPreferences] =
    useState<NavigationPreferences>(() =>
      parseNavigationPreferences(localStorage.getItem(NAVIGATION_PREFERENCES_KEY)));
  const [zone, setZoneRaw] = useState<Zone>(() =>
    ["auto", "settings"].includes(localStorage.getItem("hara.zone") ?? "") ? "chat"
      : initialAppPlace(localStorage.getItem("hara.zone"), navigationPreferences));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsDialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!settingsOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    settingsDialogRef.current?.querySelector<HTMLElement>("button")?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, [settingsOpen]);
  const zoneRef = useRef<Zone>(zone);
  const workbenchPlaceRef = useRef<"chat" | "projects">(
    localStorage.getItem("hara.workbench.place") === "projects" || zone === "projects"
      ? "projects"
      : "chat",
  );
  const sessionOpenRequestRef = useRef(0);
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const pluginsRef = useRef<PluginInfo[] | null>(null);
  const pluginNavigation = useMemo<PluginNavigationContribution[]>(() =>
    pluginNavigationContributions(
      (plugins ?? []).flatMap((plugin) => plugin.enabled
        ? (plugin.panels ?? []).map((panel) => ({
            plugin: plugin.name,
            panelId: panel.id,
            title: panel.title,
            description: plugin.description,
            icon: panelNavigationIcon(plugin.name, panel),
          }))
        : []),
    ), [plugins]);
  const navigationContributions = useMemo<NavigationContribution[]>(() => [
    ...CORE_NAVIGATION_CONTRIBUTIONS,
    ...pluginNavigation,
  ], [pluginNavigation]);
  const pluginNavigationById = useMemo(
    () => new Map(pluginNavigation.map((contribution) => [contribution.id, contribution])),
    [pluginNavigation],
  );
  const [skills, setSkills] = useState<SkillInfo[] | null>(null);
  const capabilitySkillsCwdRef = useRef<string | undefined>(undefined);
  const capabilityCatalogRequestRef = useRef(0);
  const [panelBusy, setPanelBusy] = useState("");
  const [starterBusy, setStarterBusy] = useState(false);
  const [assistantCreating, setAssistantCreating] = useState(false);
  const [sessionCreating, setSessionCreating] = useState(false);
  const sessionCreatingRef = useRef(false);
  const [engineRestarting, setEngineRestarting] = useState(false);
  const [engineRestartInterlockOpen, setEngineRestartInterlockOpen] = useState(false);
  const [engineStoppingSessionId, setEngineStoppingSessionId] = useState<string | null>(null);
  useEffect(() => {
    if (engineStoppingSessionId && !busy[engineStoppingSessionId]) {
      setEngineStoppingSessionId(null);
    }
  }, [busy, engineStoppingSessionId]);
  // settings place: context column = group anchors, stage = the selected group's forms
  const [setSec, setSettingsSection] = useState<SettingsSection>("providers");
  const settingsSectionRef = useRef(setSec);
  const setSetSec = useCallback((section: SettingsSection) => {
    if (settingsSectionRef.current !== section) {
      sessionOpenRequestRef.current += 1;
      setAutoReplay(null);
    }
    settingsSectionRef.current = section;
    setSettingsSection(section);
  }, []);
  const [sidebarPreferencesOpen, setSidebarPreferencesOpen] = useState(false);
  const [securitySettingsAnchor, setSecuritySettingsAnchor] = useState<SecuritySettingsAnchor | null>(null);
  const openSecuritySettings = (anchor: SecuritySettingsAnchor): boolean => {
    if (!setZone("settings")) return false;
    setSecuritySettingsAnchor(anchor);
    setSetSec("security");
    return true;
  };
  useEffect(() => {
    if (setSec !== "security" || !securitySettingsAnchor) return;
    const target = document.getElementById(securitySettingsAnchor);
    if (!target) return;
    target.scrollIntoView({ block: securitySettingsAnchor === "settings-jev-api-key" ? "center" : "start" });
    target.focus({ preventScroll: true });
    setSecuritySettingsAnchor(null);
  }, [securitySettingsAnchor, setSec]);
  const [visionSettingsFocusRequest, setVisionSettingsFocusRequest] = useState(0);
  const [organizationEnrollmentFocusRequest, setOrganizationEnrollmentFocusRequest] = useState(0);
  // Context-owned extension screen. A panel/file never changes owner when the user changes place.
  const [projPanels, setProjPanels] = useState<Record<string, ProjectPanel[]>>({});
  const [extensionDockState, setExtensionDockState] = useState<ExtensionDockState>(emptyExtensionDockState);
  const [hiddenExtensionContexts, setHiddenExtensionContexts] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const hiddenExtensionContextsRef = useRef(hiddenExtensionContexts);
  hiddenExtensionContextsRef.current = hiddenExtensionContexts;
  const extensionWindowContextRef = useRef("");
  const extensionDockStateRef = useRef(extensionDockState);
  extensionDockStateRef.current = extensionDockState;
  useEffect(() => {
    if (phase !== "ready") return;
    // Only the conversational Workbench needs extra horizontal room for a true left-chat/right-result split.
    // Office promotes an opened document to its full main stage and therefore must not resize the native window.
    const context: ExtensionContext | null = (zone === "chat" || zone === "projects") && active
      ? { place: zone, sessionId: active }
      : null;
    const contextKey = context ? extensionContextKey(context) : null;
    const tab = context ? activeExtensionTabForContext(extensionDockState, context) : null;
    const visibleKey = contextKey && tab && !hiddenExtensionContexts.has(contextKey)
      ? contextKey
      : "";
    if (!visibleKey || extensionWindowContextRef.current === visibleKey) {
      if (!visibleKey) extensionWindowContextRef.current = "";
      return;
    }
    extensionWindowContextRef.current = visibleKey;
    void invoke("ensure_extension_window_width").catch(() => {
      // Layout still remains a true in-window split when native expansion is unavailable.
    });
  }, [active, extensionDockState, hiddenExtensionContexts, phase, zone]);
  const revealExtensionItem = useCallback((item: ExtensionDockItem) => {
    const key = extensionItemContextKey(item);
    setHiddenExtensionContexts((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }, []);
  const setExtensionDock = useCallback((next: ExtensionDockItem | null) => {
    if (next) revealExtensionItem(next);
    setExtensionDockState((state) => {
      const current = activeExtensionTab(state);
      if (!next) return current ? closeExtensionTab(state, current.id) : state;
      return upsertExtensionTab(state, next);
    });
  }, [revealExtensionItem]);
  const offerExtensionTab = useCallback((tab: ExtensionDockItem, activate = true) => {
    if (activate) revealExtensionItem(tab);
    setExtensionDockState((state) => {
      const previousActiveId = state.activeId;
      const next = upsertExtensionTab(state, tab);
      return activate ? next : { ...next, activeId: previousActiveId };
    });
  }, [revealExtensionItem]);
  const clearExtensionDock = useCallback(() => {
    setExtensionDockState(emptyExtensionDockState());
    setHiddenExtensionContexts(new Set());
  }, []);
  const [extensionLoading, setExtensionLoading] = useState(false);
  const [home, setHome] = useState("");
  const [unread, setUnread] = useState<Record<string, boolean>>({});
  const [autoUnread, setAutoUnread] = useState(0); // ambient counter — never mixes with manual unread
  const [autoView, setAutoView] = useState<AutomationViewId>("tasks");
  const [autoForking, setAutoForking] = useState(false);
  const autoForkingRef = useRef(false);
  const [auto, setAuto] = useState<AutomationListResult | null | "old-server">(null);
  const refreshAuto = useCallback(async (): Promise<void> => {
    const client = clientRef.current;
    if (!client) return;
    if (spaceDirectoryRef.current?.activeId !== "personal") {
      setAuto(null);
      return;
    }
    try {
      const next = await client.listAutomation();
      if (clientRef.current !== client || spaceDirectoryRef.current?.activeId !== "personal") return;
      // Gateway conversations live in Workbench, not in scheduled-task history or its unread count.
      setAuto(next ? { ...next, sessions: next.sessions.filter((run) => run.source === "cron") } : "old-server");
    } catch {
      // The connection banner owns transport failures. Focus/interval refresh will retry.
    }
  }, []);
  const [artifacts, setArtifacts] = useState<{ artifacts: ArtifactSummary[]; invalid: number; truncated: boolean } | null | "old-server">(null);
  const artifactsRef = useRef(artifacts);
  artifactsRef.current = artifacts;
  const [activeArtifact, setActiveArtifact] = useState<ArtifactDetails | null>(null);
  const [activePresentation, setActivePresentation] = useState<PresentationArtifactDetails | null>(null);
  const [presentationPreviewHtml, setPresentationPreviewHtml] = useState<string | null>(null);
  const [artifactRevisions, setArtifactRevisions] = useState<ArtifactRevision[]>([]);
  const [artifactValidationReport, setArtifactValidationReport] = useState<ArtifactValidationReport | null>(null);
  const [artifactExportReceipt, setArtifactExportReceipt] = useState<ArtifactExportReceipt | null>(null);
  const [artifactBusy, setArtifactBusy] = useState<"" | "import" | "open" | "save" | "verify" | "export">("");
  const artifactOpenRequestRef = useRef(0);
  const refreshArtifacts = useCallback(async (): Promise<void> => {
    const client = clientRef.current;
    if (!client) return;
    if (spaceDirectoryRef.current?.activeId !== "personal") {
      setArtifacts(null);
      return;
    }
    try {
      const next = await client.listArtifacts();
      if (clientRef.current !== client || spaceDirectoryRef.current?.activeId !== "personal") return;
      setArtifacts(next ?? "old-server");
    } catch {
      // The main connection banner owns transport failures; a later zone entry retries this read.
    }
  }, []);
  // 🤖 place: read-only replay of an automated run (never a live conversation — fork to continue)
  const [autoReplay, setAutoReplay] = useState<{ id: string; title: string; sourceName?: string; cwd: string; items: { role: string; text: string }[] } | null>(null);
  // Start empty until the authoritative Space directory arrives. This prevents a company launch from
  // briefly rendering legacy Personal project paths before the active tenant is known.
  const [projectListState, setProjectListState] = useState<ProjectListState>({
    spaceId: "",
    opened: [],
    hidden: [],
  });
  useEffect(() => {
    const spaceId = spaceDirectory?.activeId;
    if (!spaceId) return;
    setProjectListState((current) => current.spaceId === spaceId
      ? current
      : projectListStateForSpace(spaceId, (key) => localStorage.getItem(key)));
  }, [spaceDirectory?.activeId]);
  const openedProjects = projectListState.opened;
  const [locale, setLocale] = useState<Locale>(detectLocale());
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(
    () => loadThemePreference(),
  );
  useEffect(
    () => bindThemePreference(themePreference),
    [themePreference],
  );
  const chooseTheme = useCallback((preference: ThemePreference) => {
    saveThemePreference(preference);
    applyThemePreference(preference);
    setThemePreferenceState(preference);
  }, []);
  const t = useMemo(() => makeT(locale), [locale]);
  const groupsCopy = useMemo<GroupsCopy>(() => {
    const translate = makeT(locale);
    return {
      locale,
      sidebarTitle: translate("groupsSidebarTitle"),
      disabled: translate("groupsDisabled"),
      sidebarHint: translate("groupsSidebarHint"),
      eyebrow: translate("groupsEyebrow"),
      title: translate("groupsTitle"),
      description: translate("groupsDescription"),
      entryVisible: translate("groupsEntryVisible"),
      entryVisibleHint: translate("groupsEntryVisibleHint"),
      remoteOff: translate("groupsRemoteOff"),
      remoteOffHint: translate("groupsRemoteOffHint"),
      publicTitle: translate("groupsPublicTitle"),
      publicHint: translate("groupsPublicHint"),
      organizationTitle: translate("groupsOrganizationTitle"),
      organizationHint: translate("groupsOrganizationHint"),
      boundaryTitle: translate("groupsBoundaryTitle"),
      boundaryHint: translate("groupsBoundaryHint"),
      manage: translate("groupsManage"),
      hide: translate("groupsHide"),
      directoryLoading: translate("groupsDirectoryLoading"),
      directoryError: translate("groupsDirectoryError"),
      retry: translate("groupsRetry"),
      organizations: translate("groupsOrganizations"),
      noOrganizations: translate("groupsNoOrganizations"),
      noOrganizationsHint: translate("groupsNoOrganizationsHint"),
      manageOrganizations: translate("groupsManageOrganizations"),
      activeOrganization: translate("groupsActiveOrganization"),
      selectedOrganization: translate("groupsSelectedOrganization"),
      deskConnected: translate("groupsDeskConnected"),
      deskNotConnected: translate("groupsDeskNotConnected"),
      deskNeedsRebind: translate("groupsDeskNeedsRebind"),
      switchLocked: translate("groupsSwitchLocked"),
      switchOrganization: translate("groupsSwitchOrganization"),
      switchingOrganization: translate("groupsSwitchingOrganization"),
      readOnly: translate("groupsReadOnly"),
      managed: translate("groupsManaged"),
      joinOrganization: translate("groupsJoinOrganization"),
      readyTitle: translate("groupsReadyTitle"),
      readyHint: translate("groupsReadyHint"),
      readBoard: translate("groupsReadBoard"),
      readingBoard: translate("groupsReadingBoard"),
      refreshBoard: translate("groupsRefreshBoard"),
      registrationTitle: translate("groupsRegistrationTitle"),
      registrationHint: translate("groupsRegistrationHint"),
      rebindHint: translate("groupsRebindHint"),
      legacyUnbound: translate("groupsLegacyUnbound"),
      tasksMetric: translate("groupsTasksMetric"),
      agentsMetric: translate("groupsAgentsMetric"),
      activityMetric: translate("groupsActivityMetric"),
      circlesMetric: translate("groupsCirclesMetric"),
      lastRead: translate("groupsLastRead"),
      truncated: translate("groupsTruncated"),
      noTasks: translate("groupsNoTasks"),
      noTasksHint: translate("groupsNoTasksHint"),
      taskDetails: translate("groupsTaskDetails"),
      backToBoard: translate("groupsBackToBoard"),
      pinnedOrganization: translate("groupsPinnedOrganization"),
      taskTimeline: translate("groupsTaskTimeline"),
      noTimeline: translate("groupsNoTimeline"),
      createdBy: translate("groupsCreatedBy"),
      claimedBy: translate("groupsClaimedBy"),
      risk: translate("groupsRisk"),
      stateOpen: translate("groupsStateOpen"),
      stateClaimed: translate("groupsStateClaimed"),
      stateBlocked: translate("groupsStateBlocked"),
      stateWaitingUser: translate("groupsStateWaitingUser"),
      stateWaitingRelease: translate("groupsStateWaitingRelease"),
      stateWaitingVerification: translate("groupsStateWaitingVerification"),
      stateReview: translate("groupsStateReview"),
      stateDone: translate("groupsStateDone"),
      stateCancelled: translate("groupsStateCancelled"),
      kindFeedback: translate("groupsKindFeedback"),
      kindDispatch: translate("groupsKindDispatch"),
      riskLow: translate("groupsRiskLow"),
      riskHigh: translate("groupsRiskHigh"),
      createWork: translate("groupsCreateWork"),
      createFeedback: translate("groupsCreateFeedback"),
      createTask: translate("groupsCreateTask"),
      createTitle: translate("groupsCreateTitle"),
      createTitlePlaceholder: translate("groupsCreateTitlePlaceholder"),
      createBody: translate("groupsCreateBody"),
      createBodyPlaceholder: translate("groupsCreateBodyPlaceholder"),
      priority: translate("groupsPriority"),
      severity: translate("groupsSeverity"),
      priorityUrgent: translate("groupsPriorityUrgent"),
      priorityHigh: translate("groupsPriorityHigh"),
      priorityNormal: translate("groupsPriorityNormal"),
      priorityLow: translate("groupsPriorityLow"),
      severityCritical: translate("groupsSeverityCritical"),
      severityMajor: translate("groupsSeverityMajor"),
      severityMinor: translate("groupsSeverityMinor"),
      severityCosmetic: translate("groupsSeverityCosmetic"),
      taskActions: translate("groupsTaskActions"),
      claimTask: translate("groupsClaimTask"),
      reclaimTask: translate("groupsReclaimTask"),
      claimExpiredHint: translate("groupsClaimExpiredHint"),
      riskApprovalRequired: translate("groupsRiskApprovalRequired"),
      acknowledgeRisk: translate("groupsAcknowledgeRisk"),
      acknowledgeRiskConfirm: translate("groupsAcknowledgeRiskConfirm"),
      moveTo: translate("groupsMoveTo"),
      actionNote: translate("groupsActionNote"),
      actionNotePlaceholder: translate("groupsActionNotePlaceholder"),
      releaseVersion: translate("groupsReleaseVersion"),
      verificationSteps: translate("groupsVerificationSteps"),
      applyTransition: translate("groupsApplyTransition"),
      cancelTask: translate("groupsCancelTask"),
      cancelConfirm: translate("groupsCancelConfirm"),
      addComment: translate("groupsAddComment"),
      commentPlaceholder: translate("groupsCommentPlaceholder"),
      comments: translate("groupsComments"),
      noComments: translate("groupsNoComments"),
      saving: translate("groupsSaving"),
      manageUnavailable: translate("groupsManageUnavailable"),
      taskSessionOwned: translate("groupsTaskSessionOwned"),
      occurrence: translate("groupsOccurrence"),
      sources: translate("groupsSources"),
      diffs: translate("groupsDiffs"),
      sla: translate("groupsSla"),
    };
  }, [locale]);
  const [groupsDirectory, setGroupsDirectory] = useState<GroupsDirectoryState>({
    phase: "idle",
  });
  const [groupsState, dispatchGroups] = useReducer(
    groupsReducer,
    undefined,
    initialGroupsState,
  );
  const groupsRequestGenerationRef = useRef(0);
  const groupsDirectoryRequestRef = useRef(0);
  const groupsActivationRequestRef = useRef(0);
  const groupsSwitchingProfileRef = useRef("");
  const [groupsSwitchingProfileId, setGroupsSwitchingProfileId] = useState("");
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const timelineFollowRef = useRef(true);
  const timelineScrollFrameRef = useRef<number | null>(null);
  const timelineLastSessionRef = useRef<string | null>(null);
  const timelineLastItemCountRef = useRef(0);
  const [timelineHasNewContent, setTimelineHasNewContent] = useState(false);
  const activeRef = useRef<string | null>(null);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  useEffect(() => {
    void invoke<string>("get_home").then(setHome).catch(() => {});
    void (async () => {
      if (!(await isPermissionGranted().catch(() => false))) await requestPermission().catch(() => {});
    })();
  }, []);
  // Automation state is local RPC data, not a model turn. Refreshing it on focus and every 30 seconds
  // keeps next-run/health/result state honest without consuming model tokens, even with its shortcut hidden.
  useEffect(() => {
    if (phase !== "ready" || spaceDirectory?.activeId !== "personal") return;
    void refreshAuto();
    const intervalId = window.setInterval(() => void refreshAuto(), 30_000);
    const onFocus = () => void refreshAuto();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
    };
  }, [phase, refreshAuto, spaceDirectory?.activeId]);
  // dock badge = manual unread count (interruption-grade only; ambient automation never badges)
  useEffect(() => {
    const n = Object.values(unread).filter(Boolean).length;
    void invoke("set_badge", { count: n > 0 ? n : null }).catch(() => {});
  }, [unread]);
  const sessionsRef = useRef<SessionInfo[]>([]);
  const refreshSessionsRef = useRef<() => Promise<void>>(async () => {});
  const quarantineCompanySession = useCallback((
    sessionId: string,
    reason: string,
    rejectedProfileId?: string,
  ) => {
    const session = sessionsRef.current.find((candidate) => candidate.id === sessionId);
    const directory = spaceDirectoryRef.current;
    if (!session || !directory) return;
    const targetSpaceId = sessionSpaceId(session, directory);
    if (targetSpaceId === "personal") return;

    setSessionReadOnly(sessionId, { reason });
    const nextDirectory = {
      ...directory,
      spaces: directory.spaces.map((space) => space.id === targetSpaceId
        ? { ...space, accessState: "invalid" as const }
        : space),
    };
    spaceDirectoryRef.current = nextDirectory;
    setSpaceDirectory(nextDirectory);
    setOrganizationRoutes((current) => current ? {
      ...current,
      connections: current.connections.map((connection) => (
        organizationConnectionSpaceId(connection) === targetSpaceId
          ? { ...connection, accessState: "invalid" as const }
          : connection
      )),
    } : current);
    const rejectedRouteId = rejectedProfileId ?? session.profileId;
    setProviderRoutes((current) => current && current.current.profileId === rejectedRouteId
      ? {
          ...current,
          current: {
            ...current.current,
            authenticated: false,
            tokenExpired: true,
          },
        }
      : current);
  }, [setSessionReadOnly]);
  type PersonalLocalSurfaceScope = {
    client: HaraClient;
    sessionId: string;
    cwd: string;
    profileId: string;
    persistedSpaceId: string;
    switchGeneration: number;
  };
  const personalLocalSurfaceSession = useCallback((sessionId: string): SessionInfo | null => {
    const directory = spaceDirectoryRef.current;
    if (!directory || directory.activeId !== "personal") return null;
    const session = sessionsRef.current.find((candidate) => candidate.id === sessionId);
    return session && sessionSpaceId(session, directory) === "personal" ? session : null;
  }, []);
  const capturePersonalLocalSurfaceScope = useCallback((sessionId: string): PersonalLocalSurfaceScope | null => {
    const client = clientRef.current;
    const session = personalLocalSurfaceSession(sessionId);
    if (!client?.connected || !session) return null;
    return {
      client,
      sessionId,
      cwd: session.cwd,
      profileId: session.profileId ?? "",
      persistedSpaceId: session.spaceId ?? "",
      switchGeneration: spaceSwitchRequestRef.current,
    };
  }, [personalLocalSurfaceSession]);
  const personalLocalSurfaceScopeIsCurrent = useCallback((scope: PersonalLocalSurfaceScope): boolean => {
    const session = personalLocalSurfaceSession(scope.sessionId);
    return clientRef.current === scope.client
      && scope.client.connected
      && spaceSwitchRequestRef.current === scope.switchGeneration
      && !!session
      && session.cwd === scope.cwd
      && (session.profileId ?? "") === scope.profileId
      && (session.spaceId ?? "") === scope.persistedSpaceId;
  }, [personalLocalSurfaceSession]);
  type RememberedSessions = Record<Extract<SessionPlace, "chat" | "projects">, string | null>;
  const activeByZoneRef = useRef<Record<string, RememberedSessions>>({});
  const rememberedSessionsForSpace = (spaceId = spaceDirectoryRef.current?.activeId ?? "personal"): RememberedSessions => {
    const current = activeByZoneRef.current[spaceId];
    if (current) return current;
    const created: RememberedSessions = { chat: null, projects: null };
    activeByZoneRef.current[spaceId] = created;
    return created;
  };
  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);
  useEffect(() => {
    pluginsRef.current = plugins;
  }, [plugins]);
  const rememberSession = (id: string, session: SessionPlaceInput) => {
    const place = sessionPlace(session);
    if (place === "chat" || place === "projects") {
      const known = sessionsRef.current.find((candidate) => candidate.id === id);
      const spaceId = known
        ? sessionSpaceId(known, spaceDirectoryRef.current)
        : spaceDirectoryRef.current?.activeId ?? "personal";
      rememberedSessionsForSpace(spaceId)[place] = id;
    }
  };
  const rememberSessionApproval = useCallback((sessionId: string, approval?: ApprovalMode) => {
    if (!approval) return;
    const next = sessionsRef.current.map((session) =>
      session.id === sessionId ? { ...session, approval } : session);
    sessionsRef.current = next;
    setSessions(next);
  }, []);
  const activateSession = (id: string, hint?: SessionPlaceInput) => {
    const session = hint ?? sessionsRef.current.find((candidate) => candidate.id === id);
    if (session) rememberSession(id, session);
    activeRef.current = id;
    setActive(id);
    setContactDirectoryOpen(false);
  };
  const clearActiveSession = (id: string) => {
    for (const remembered of Object.values(activeByZoneRef.current)) {
      if (remembered.chat === id) remembered.chat = null;
      if (remembered.projects === id) remembered.projects = null;
    }
    if (activeRef.current === id) {
      activeRef.current = null;
      setActive(null);
    }
  };
  const interruptedSessionsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!spaceDirectory) return;
    const inaccessible = new Set<string>();
    for (const session of sessions) {
      const availability = sessionSpaceAvailability(session, spaceDirectory);
      if (availability !== "current" && availability !== "switchable") {
        inaccessible.add(session.id);
      }
    }
    if (inaccessible.size) setUnread((current) => {
      let changed = false;
      const next = { ...current };
      for (const id of inaccessible) {
        if (next[id]) {
          next[id] = false;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [sessions, spaceDirectory]);
  const hydrateLegacyTaskState = useCallback((
    client: HaraClient,
    sessionId: string,
    task?: ResumedTaskSnapshot,
  ) => {
    if (!task || client.supportsEvent("event.task_state")) return;
    const event = restoredTaskLifecycle(sessionId, task);
    const nextTaskStates = { ...taskStatesRef.current, [sessionId]: event };
    taskStatesRef.current = nextTaskStates;
    setTaskStates(nextTaskStates);
    const live = taskStateIsLive(event.state);
    if (live) activeTurnsRef.current[sessionId] = event.turnId;
    else delete activeTurnsRef.current[sessionId];
    setSessionBusy(sessionId, live);
  }, [setSessionBusy]);
  const [q, setQ] = useState("");
  const [workbenchInboxMode, setWorkbenchInboxMode] = useState<WorkbenchInboxMode>("agents");
  const [workbenchInboxTarget, setWorkbenchInboxTarget] = useState<WorkbenchInboxTarget | null>(null);
  const workbenchInboxTargetRef = useRef(workbenchInboxTarget);
  workbenchInboxTargetRef.current = workbenchInboxTarget;
  const [externalSources, setExternalSources] = useState<ExternalSessionSourceInfo[] | null>(null);
  const [externalSessions, setExternalSessions] = useState<ExternalSessionInfo[]>([]);
  const [externalSessionSourceId, setExternalSessionSourceId] = useState<ExternalSessionSourceId>("runtime");
  const [externalSessionsNextCursor, setExternalSessionsNextCursor] = useState<string | null>(null);
  const [externalSessionsLoading, setExternalSessionsLoading] = useState(false);
  const [externalSessionsError, setExternalSessionsError] = useState("");
  const [externalSessionsRefreshRevision, setExternalSessionsRefreshRevision] = useState(0);
  const [externalTranscript, setExternalTranscript] = useState<ExternalSessionReadResult | null>(null);
  const [externalTranscriptLoading, setExternalTranscriptLoading] = useState(false);
  const [externalSessionActionError, setExternalSessionActionError] = useState("");
  const [externalSessionActionErrors, setExternalSessionActionErrors] = useState<Record<string, string>>({});
  const [externalSessionActions, setExternalSessionActions] = useState<Record<string, "resume" | "turn" | "interrupt" | "remove">>({});
  const [externalSessionCreatingKind, setExternalSessionCreatingKind] = useState<ExternalRuntimeAgentKind | null>(null);
  const [externalSessionActivity, setExternalSessionActivity] = useState<Record<string, ExternalSessionActivity[]>>({});
  const [externalSessionApprovals, setExternalSessionApprovals] = useState<Record<string, ExternalSessionApproval>>({});
  const [externalQuestions, setExternalQuestions] = useState<ExternalQuestionState>({});
  const [delegatedApprovals, setDelegatedApprovals] = useState<DelegatedApprovalState>({});
  const delegatedApprovalSubmissionRef = useRef<ReturnType<typeof createDelegatedApprovalSubmission> | null>(null);
  if (!delegatedApprovalSubmissionRef.current) delegatedApprovalSubmissionRef.current = createDelegatedApprovalSubmission(() => crypto.randomUUID());
  const delegatedApprovalsRef = useRef(delegatedApprovals);
  delegatedApprovalsRef.current = delegatedApprovals;
  const externalQuestionsRef = useRef(externalQuestions);
  externalQuestionsRef.current = externalQuestions;
  const [interactionClock, setInteractionClock] = useState(Date.now);
  const nextInteractionExpiry = [...Object.values(externalQuestions), ...Object.values(delegatedApprovals)].reduce((earliest, entry) => {
    const expiry = Date.parse(entry.request.expiresAt);
    return !entry.outcome && expiry > interactionClock ? Math.min(earliest, expiry) : earliest;
  }, Infinity);
  useEffect(() => {
    setInteractionClock(Date.now());
    if (!Number.isFinite(nextInteractionExpiry)) return;
    const timer = window.setTimeout(() => setInteractionClock(Date.now()), Math.max(0, nextInteractionExpiry - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [nextInteractionExpiry]);
  const externalSessionsRequestRef = useRef(0);
  const externalTranscriptRequestRef = useRef(0);
  const externalActivitySequenceRef = useRef(0);
  const externalActiveTurnsRef = useRef<Record<string, string>>({});
  const externalCommandRetriesRef = useRef<RemoteCommandRetryTracker | null>(null);
  if (!externalCommandRetriesRef.current) {
    externalCommandRetriesRef.current = new RemoteCommandRetryTracker({ storage: localStorage });
  }
  const beginExternalCommand = useCallback(async (
    client: HaraClient,
    method: RemoteCommandMethod,
    sessionId: string,
    payload: string,
  ): Promise<string | undefined> => client.supportsFeature(EXTERNAL_DURABLE_COMMAND_FEATURE)
    ? externalCommandRetriesRef.current!.begin(method, sessionId, payload)
    : undefined, []);
  const refreshExternalTranscriptRef = useRef<(sessionId: string) => void>(() => {});
  const externalSessionTargetId = workbenchInboxTarget?.kind === "external" ? workbenchInboxTarget.id : null;
  const refreshExternalSessions = useCallback(() => {
    setExternalSessionsRefreshRevision((revision) => revision + 1);
  }, []);
  useEffect(() => {
    if (phase !== "ready" || workbenchInboxMode !== "external") return;
    if ((spaceDirectory?.activeId ?? "personal") !== "personal") {
      externalSessionsRequestRef.current += 1;
      setExternalSources(null);
      setExternalSessions([]);
      setExternalSessionsNextCursor(null);
      setExternalSessionsError("");
      setExternalSessionsLoading(false);
      return;
    }
    const client = clientRef.current;
    if (!client) return;
    // Desktop 0.1.131 defaulted to Hara Live before negotiating with the engine. An older sidecar only
    // accepts `codex` or `claude`, so never put `runtime` on that wire during a staggered upgrade.
    if (externalSessionSourceId === "runtime" && !client.supports("external.sessions.create")) {
      setExternalSessionSourceId("codex");
      return;
    }
    const requestId = ++externalSessionsRequestRef.current;
    setExternalSessionsNextCursor(null);
    setExternalSessionsLoading(true);
    setExternalSessionsError("");
    const timer = window.setTimeout(() => {
      void client.listExternalSessions({ sourceId: externalSessionSourceId, limit: 100, ...(q.trim() ? { search: q.trim() } : {}) })
        .then((result) => {
          if (clientRef.current !== client || externalSessionsRequestRef.current !== requestId) return;
          if (!result) {
            setExternalSources(null);
            setExternalSessions([]);
            setExternalSessionsNextCursor(null);
            setExternalSessionsError(makeT(locale)("externalSessionsOldEngine"));
            return;
          }
          setExternalSources(result.sources);
          setExternalSessions(result.sessions);
          setExternalSessionsNextCursor(result.page.nextCursor ?? null);
        })
        .catch((error: any) => {
          if (clientRef.current !== client || externalSessionsRequestRef.current !== requestId) return;
          setExternalSessionsError(String(error?.message ?? error).slice(0, 240));
        })
        .finally(() => {
          if (clientRef.current === client && externalSessionsRequestRef.current === requestId) {
            setExternalSessionsLoading(false);
          }
        });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [externalSessionSourceId, externalSessionsRefreshRevision, locale, phase, q, spaceDirectory?.activeId, workbenchInboxMode]);
  const loadMoreExternalSessions = useCallback(async () => {
    const cursor = externalSessionsNextCursor;
    const client = clientRef.current;
    if (
      !cursor
      || !client
      || externalSessionsLoading
      || (spaceDirectory?.activeId ?? "personal") !== "personal"
    ) return;
    const requestId = ++externalSessionsRequestRef.current;
    setExternalSessionsLoading(true);
    setExternalSessionsError("");
    try {
      const result = await client.listExternalSessions({
        sourceId: externalSessionSourceId,
        cursor,
        limit: 100,
        ...(q.trim() ? { search: q.trim() } : {}),
      });
      if (clientRef.current !== client || externalSessionsRequestRef.current !== requestId) return;
      if (!result) {
        setExternalSessionsNextCursor(null);
        setExternalSessionsError(makeT(locale)("externalSessionsOldEngine"));
        return;
      }
      setExternalSources(result.sources);
      setExternalSessions((current) => {
        const seen = new Set(current.map((session) => session.id));
        return [...current, ...result.sessions.filter((session) => !seen.has(session.id))];
      });
      setExternalSessionsNextCursor(result.page.nextCursor ?? null);
    } catch (error: any) {
      if (clientRef.current !== client || externalSessionsRequestRef.current !== requestId) return;
      // Provider cursors are one-use and expire. A failed continuation must refresh rather than replay it.
      setExternalSessionsNextCursor(null);
      setExternalSessionsError(String(error?.message ?? error).slice(0, 240));
    } finally {
      if (clientRef.current === client && externalSessionsRequestRef.current === requestId) {
        setExternalSessionsLoading(false);
      }
    }
  }, [externalSessionSourceId, externalSessionsLoading, externalSessionsNextCursor, locale, q, spaceDirectory?.activeId]);

  const refreshExternalTranscript = useCallback((sessionId: string) => {
    const client = clientRef.current;
    if (!client || !client.supports("external.sessions.read")) {
      setExternalTranscript(null);
      setExternalTranscriptLoading(false);
      setExternalSessionActionErrors((current) => ({ ...current, [sessionId]: makeT(locale)("externalSessionsOldEngine") }));
      return;
    }
    const requestId = ++externalTranscriptRequestRef.current;
    setExternalTranscriptLoading(true);
    setExternalSessionActionErrors((current) => ({ ...current, [sessionId]: "" }));
    void client.readExternalSession(sessionId)
      .then((result) => {
        if (clientRef.current !== client || externalTranscriptRequestRef.current !== requestId) return;
        setExternalTranscript(result);
        setExternalSessions((current) => current.map((session) => (
          session.id === result.session.id ? result.session : session
        )));
        // Once the provider transcript has caught up, retire the optimistic/live projection. Keeping both
        // renders every user and agent message twice after a completed turn.
        setExternalSessionActivity((current) => ({ ...current, [sessionId]: [] }));
      })
      .catch((error: any) => {
        if (clientRef.current !== client || externalTranscriptRequestRef.current !== requestId) return;
        setExternalTranscript(null);
        setExternalSessionActionErrors((current) => ({ ...current, [sessionId]: String(error?.message ?? error).slice(0, 240) }));
      })
      .finally(() => {
        if (clientRef.current === client && externalTranscriptRequestRef.current === requestId) {
          setExternalTranscriptLoading(false);
        }
      });
  }, [locale]);
  refreshExternalTranscriptRef.current = refreshExternalTranscript;

  useEffect(() => {
    if (
      phase !== "ready"
      || workbenchInboxMode !== "external"
      || (spaceDirectory?.activeId ?? "personal") !== "personal"
      || !externalSessionTargetId
    ) {
      externalTranscriptRequestRef.current += 1;
      setExternalTranscript(null);
      setExternalTranscriptLoading(false);
      setExternalSessionActionError("");
      return;
    }
    refreshExternalTranscript(externalSessionTargetId);
  }, [externalSessionTargetId, phase, refreshExternalTranscript, spaceDirectory?.activeId, workbenchInboxMode]);
  const [upd, setUpd] = useState("");
  const [updateTone, setUpdateTone] = useState<"neutral" | "success" | "warning" | "error">("neutral");
  const [updating, setUpdating] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const [updateNoticeVisible, setUpdateNoticeVisible] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<DesktopUpdateProgress | null>(null);
  const [updateStorage, setUpdateStorage] = useState<DesktopUpdateStorageStatus | null>(null);
  const [updateStorageBusy, setUpdateStorageBusy] = useState(false);
  const [updateStorageNotice, setUpdateStorageNotice] = useState<{
    tone: "success" | "warning" | "error";
    title: string;
  } | null>(null);
  const updateVersion = useDesktopVersion("legacy");
  const desktopVersion = updateVersion.info?.desktop ?? "";
  const updatesAllowed = updateVersion.availability === "ready";
  const updateAllowedRef = useRef(updatesAllowed);
  updateAllowedRef.current = updatesAllowed;
  const [legacyChecking, setLegacyChecking] = useState(false);
  const [legacyCheckedAt, setLegacyCheckedAt] = useState<number | null>(null);
  const [legacyUpdateFailure, setLegacyUpdateFailure] = useState<"automatic" | "check" | "download" | null>(null);
  const updateAttempt = useRef<{ manual: boolean; dismissed: boolean } | null>(null);
  const autoCheckStarted = useRef(false);
  useEffect(() => () => { updateAttempt.current = null; autoCheckStarted.current = false; }, []);
  const [commandLineHara, setCommandLineHara] = useState<CommandLineHaraStatus | null>(null);
  const [commandLineBusy, setCommandLineBusy] = useState(false);
  const [commandLineNotice, setCommandLineNotice] = useState("");
  const [commandLineTone, setCommandLineTone] = useState<"success" | "error">("success");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [updAvail, setUpdAvail] = useState("");
  const pendingDesktopUpdateRef = useRef<PendingDesktopUpdate | null>(null);
  const pendingRef = useRef<"assistant" | "project" | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const apiRef = useRef<{ setZone: (z: Zone) => void; openAutomations: (view?: AutomationViewId) => boolean; openAssistant: () => void; openProject: () => void }>({ setZone: () => {}, openAutomations: () => false, openAssistant: () => {}, openProject: () => {} });
  // Follow-up queue: current engines atomically start-or-steer text through session.submit. Attachments
  // stay with their text as one fresh turn because an active model round cannot absorb new file context.
  const [queue, setQueue] = useState<Record<string, QueuedInput[]>>({});
  const queueRef = useRef(queue);
  const pendingInputSequenceRef = useRef(0);
  const retryingQueuedInputsRef = useRef(new Set<string>());
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  const [pins, setPins] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("hara.pins") ?? "[]");
    } catch {
      return [];
    }
  });
  // context watermark per session (rides on every turn_end; codex thread/tokenUsage pattern)
  const [ctxMap, setCtxMap] = useState<Record<string, CtxInfo>>({});
  // composer autocomplete — "file" while the caret sits on an @token (codex fuzzyFileSearch),
  // "skill" while the input is a bare /command (codex slash popup)
  const [ac, setAc] = useState<{ open: boolean; items: { v: string; hint?: string }[]; sel: number; mode: "file" | "skill" }>({ open: false, items: [], sel: 0, mode: "file" });
  const acTimer = useRef<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const inputCompositionRef = useRef(false);
  const skillsRef = useRef<SkillInfo[] | null>(null); // lazy-loaded on the first "/" keystroke
  const togglePin = (id: string) => {
    setPins((p) => {
      const next = p.includes(id) ? p.filter((x) => x !== id) : [...p, id];
      localStorage.setItem("hara.pins", JSON.stringify(next));
      return next;
    });
  };

  const saveNavigationPreferences = useCallback((
    update: (current: NavigationPreferences) => NavigationPreferences,
  ) => {
    setNavigationPreferences((current) => {
      const next = update(current);
      if (next !== current) {
        localStorage.setItem(NAVIGATION_PREFERENCES_KEY, JSON.stringify(next));
      }
      return next;
    });
  }, []);

  const saveExecutionViewMode = useCallback((mode: ExecutionViewMode) => {
    setExecutionViewMode(mode);
    localStorage.setItem(EXECUTION_VIEW_PREFERENCE_KEY, mode);
  }, []);

  const refreshGroupsDirectory = useCallback(async (): Promise<void> => {
    const client = clientRef.current;
    if (!client) return;
    const requestId = ++groupsDirectoryRequestRef.current;
    setGroupsDirectory((current) => ({
      ...current,
      phase: "loading",
      error: undefined,
    }));
    try {
      // Both RPCs are local private-state reads. They run in parallel and do not contact Hara Desk.
      const cwd = home ? `${home}/.hara/workspace` : undefined;
      const [organizations, desk] = await Promise.all([
        client.listOrganizationConnections(cwd),
        client.listDeskConnections(),
      ]);
      if (requestId !== groupsDirectoryRequestRef.current || clientRef.current !== client) return;
      setOrganizationRoutes(organizations);
      if (!organizations || !desk || !client.supportsFeature("collaboration.remote.v1")) {
        setGroupsDirectory({ phase: "unsupported" });
        return;
      }
      setGroupsDirectory({
        phase: "ready",
        organizations,
        desk,
      });
      dispatchGroups({
        type: "directorySynced",
        profiles: groupsDirectoryProfiles(organizations.connections, desk.connections),
        preferredProfileId: organizations.connections.find((connection) => connection.active)?.id,
      });
    } catch (error) {
      if (requestId !== groupsDirectoryRequestRef.current || clientRef.current !== client) return;
      setGroupsDirectory({
        phase: "error",
        error: String(error instanceof Error ? error.message : error).slice(0, 240),
      });
    }
  }, [home]);

  const selectGroupsOrganization = useCallback(async (profileId: string): Promise<void> => {
    const client = clientRef.current;
    const organizations = groupsDirectory.organizations;
    const selected = organizations?.connections.find((connection) => connection.id === profileId);
    if (!client || !organizations || !selected || groupsSwitchingProfileRef.current) return;
    const targetSpaceId = organizationConnectionSpaceId(selected);
    if (targetSpaceId === spaceDirectoryRef.current?.activeId) {
      dispatchGroups({ type: "selectProfile", profileId });
      return;
    }
    if (organizations.switchLocked) {
      setErr(
        locale === "zh"
          ? "当前项目或启动配置固定了组织，解除固定后才能切换。"
          : "This project or launch configuration pins the organization. Remove the pin before switching.",
      );
      return;
    }
    groupsSwitchingProfileRef.current = profileId;
    setGroupsSwitchingProfileId(profileId);
    try {
      const switched = await switchSpaceRef.current(targetSpaceId);
      if (clientRef.current !== client) return;
      if (!switched) return;
      await refreshGroupsDirectory();
      if (clientRef.current !== client) return;
      dispatchGroups({ type: "selectProfile", profileId });
    } catch (error) {
      if (clientRef.current === client) {
        setErr(String(error instanceof Error ? error.message : error).slice(0, 240));
      }
    } finally {
      if (groupsSwitchingProfileRef.current === profileId) {
        groupsSwitchingProfileRef.current = "";
      }
      if (clientRef.current === client) setGroupsSwitchingProfileId("");
    }
  }, [
    groupsDirectory.organizations,
    locale,
    refreshGroupsDirectory,
  ]);

  const readGroupsBoard = useCallback(async (
    profileId: string,
    state: DeskTaskState,
  ): Promise<void> => {
    const client = clientRef.current;
    if (!client) return;
    const generation = ++groupsRequestGenerationRef.current;
    dispatchGroups({ type: "snapshotStarted", profileId, generation });
    try {
      const data = await client.deskSnapshot(profileId, state);
      if (!data) throw new Error(
        locale === "zh"
          ? "当前 Hara 引擎不支持组织 Desk，请更新 Desktop。"
          : "This Hara engine does not support organization Desk. Update Desktop.",
      );
      dispatchGroups({ type: "snapshotSucceeded", profileId, generation, data });
    } catch (error) {
      dispatchGroups({
        type: "snapshotFailed",
        profileId,
        generation,
        error: String(error instanceof Error ? error.message : error).slice(0, 240),
      });
    }
  }, [locale]);

  const openGroupsTask = useCallback(async (
    profileId: string,
    taskId: string,
  ): Promise<void> => {
    const client = clientRef.current;
    if (!client) return;
    dispatchGroups({ type: "openTask", profileId, taskId });
    const generation = ++groupsRequestGenerationRef.current;
    dispatchGroups({ type: "taskStarted", profileId, taskId, generation });
    try {
      const data = await client.getDeskTask(profileId, taskId);
      if (!data) throw new Error(
        locale === "zh"
          ? "当前 Hara 引擎不支持组织任务详情，请更新 Desktop。"
          : "This Hara engine does not support organization task details. Update Desktop.",
      );
      dispatchGroups({
        type: "taskSucceeded",
        profileId,
        taskId,
        generation,
        data,
      });
    } catch (error) {
      dispatchGroups({
        type: "taskFailed",
        profileId,
        taskId,
        generation,
        error: String(error instanceof Error ? error.message : error).slice(0, 240),
      });
    }
  }, [locale]);

  const groupsManagerUnavailable = useCallback((): never => {
    throw new Error(
      locale === "zh"
        ? "当前 Hara 引擎尚不支持单位任务管理，请先更新引擎。"
        : "This Hara engine does not support organization work management yet. Update the engine first.",
    );
  }, [locale]);

  const requireGroupsMutation = useCallback(<T,>(result: T | null): T => {
    if (result === null) return groupsManagerUnavailable();
    return result;
  }, [groupsManagerUnavailable]);

  const createGroupsTask = useCallback(async (
    profileId: string,
    input: DeskCreateTaskInput,
  ): Promise<DeskTaskMutationResult> => {
    const client = clientRef.current;
    if (!client) return groupsManagerUnavailable();
    return requireGroupsMutation(await client.createDeskTask(profileId, input));
  }, [groupsManagerUnavailable, requireGroupsMutation]);

  const claimGroupsTask = useCallback(async (
    profileId: string,
    taskId: string,
  ): Promise<DeskTaskMutationResult> => {
    const client = clientRef.current;
    if (!client) return groupsManagerUnavailable();
    return requireGroupsMutation(await client.claimDeskTask(profileId, taskId));
  }, [groupsManagerUnavailable, requireGroupsMutation]);

  const ackGroupsTask = useCallback(async (
    profileId: string,
    taskId: string,
  ): Promise<DeskTaskMutationResult> => {
    const client = clientRef.current;
    if (!client) return groupsManagerUnavailable();
    return requireGroupsMutation(await client.ackDeskTask(profileId, taskId));
  }, [groupsManagerUnavailable, requireGroupsMutation]);

  const transitionGroupsTask = useCallback(async (
    profileId: string,
    taskId: string,
    input: DeskTransitionTaskInput,
  ): Promise<DeskTaskMutationResult> => {
    const client = clientRef.current;
    if (!client) return groupsManagerUnavailable();
    return requireGroupsMutation(await client.transitionDeskTask(profileId, taskId, input));
  }, [groupsManagerUnavailable, requireGroupsMutation]);

  const completeGroupsTask = useCallback(async (
    profileId: string,
    taskId: string,
    input: DeskCompleteTaskInput,
  ): Promise<DeskTaskMutationResult> => {
    const client = clientRef.current;
    if (!client) return groupsManagerUnavailable();
    return requireGroupsMutation(await client.completeDeskTask(profileId, taskId, input));
  }, [groupsManagerUnavailable, requireGroupsMutation]);

  const cancelGroupsTask = useCallback(async (
    profileId: string,
    taskId: string,
    detail: string,
    claimFence?: number,
  ): Promise<DeskTaskMutationResult> => {
    const client = clientRef.current;
    if (!client) return groupsManagerUnavailable();
    return requireGroupsMutation(await client.cancelDeskTask(profileId, taskId, detail, claimFence));
  }, [groupsManagerUnavailable, requireGroupsMutation]);

  const commentGroupsTask = useCallback(async (
    profileId: string,
    taskId: string,
    body: string,
  ): Promise<void> => {
    const client = clientRef.current;
    if (!client) return groupsManagerUnavailable();
    requireGroupsMutation(await client.commentDeskTask(profileId, taskId, body));
  }, [groupsManagerUnavailable, requireGroupsMutation]);

  const openOrganizationEnrollment = useCallback(() => {
    setZone("settings");
    setSetSec("providers");
    setOrganizationEnrollmentFocusRequest((current) => current + 1);
  }, []);

  const groupsCanManage = Boolean(
    phase === "ready"
    && clientRef.current
    && [
      "desk.task.create",
      "desk.task.claim",
      "desk.task.ack",
      "desk.task.transition",
      "desk.task.complete",
      "desk.task.cancel",
      "desk.task.comment",
    ].every((method) => clientRef.current?.supports(method)),
  );

  // Entering Groups first performs two local, redacted inventory reads. Once the selected configured
  // organization is known, Groups performs one bounded board read; there is no polling or timer.
  useEffect(() => {
    if (phase !== "ready" || zone !== "groups") return;
    void refreshGroupsDirectory();
  }, [phase, zone, refreshGroupsDirectory]);

  const currentExtensionContext = (): ExtensionContext | null => {
    const currentZone = zoneRef.current;
    if (currentZone === "office") return { place: "office" };
    if (currentZone === "chat" || currentZone === "projects") {
      return { place: currentZone, sessionId: activeRef.current };
    }
    return null;
  };
  const visibleSessionWorkObject = useCallback((sessionId: string): ExtensionDockItem | null => {
    if (activeRef.current !== sessionId) return null;
    const session = sessionsRef.current.find((candidate) => candidate.id === sessionId);
    const place = session ? sessionPlace(session) : null;
    if ((place !== "chat" && place !== "projects") || zoneRef.current !== place) return null;
    const context: ExtensionContext = { place, sessionId };
    const contextKey = extensionContextKey(context);
    if (!contextKey || hiddenExtensionContextsRef.current.has(contextKey)) return null;
    return activeExtensionTabForContext(extensionDockStateRef.current, context);
  }, []);
  const textWithActiveWorkObject = useCallback((sessionId: string, text: string): string => {
    const item = visibleSessionWorkObject(sessionId);
    return item ? messageWithActiveWorkObject(item, text) : text;
  }, [visibleSessionWorkObject]);
  const discardCurrentExtensionDraft = (): boolean => {
    const context = currentExtensionContext();
    const current = context
      ? activeExtensionTabForContext(extensionDockStateRef.current, context)
      : null;
    if (!current?.dirty) return true;
    if (!window.confirm(locale === "zh"
      ? "当前演示文稿有未保存的更改。要放弃这些更改并离开吗？"
      : "The current presentation has unsaved changes. Discard them and leave?")) return false;
    const next = updateExtensionTab(
      extensionDockStateRef.current,
      current.id,
      (tab) => ({ ...tab, dirty: false }),
    );
    extensionDockStateRef.current = next;
    setExtensionDockState(next);
    return true;
  };
  const hasDirtyExtensionDraft = extensionDockState.tabs.some((tab) => tab.dirty === true);
  useEffect(() => {
    if (!hasDirtyExtensionDraft) return;
    const preventAccidentalClose = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventAccidentalClose);
    return () => window.removeEventListener("beforeunload", preventAccidentalClose);
  }, [hasDirtyExtensionDraft]);

  const setZone = (z: Zone): boolean => {
    const previousZone = zoneRef.current;
    if (z === "settings") {
      if (!discardCurrentExtensionDraft()) return false;
      preloadSettingsSection(setSec);
      const settingsClient = clientRef.current;
      if (settingsClient) {
        const requestId = ++capabilityCatalogRequestRef.current;
        capabilitySkillsCwdRef.current = sessionsRef.current.find((session) => session.id === activeRef.current)?.cwd;
        setSkills(null);
        void Promise.all([settingsClient.listPlugins(), settingsClient.listSkills(capabilitySkillsCwdRef.current)]).then(([pl, sk]) => {
          if (clientRef.current !== settingsClient || capabilityCatalogRequestRef.current !== requestId) return;
          pluginsRef.current = pl.plugins;
          setPlugins(pl.plugins);
          setSkills(sk.skills);
        }).catch(() => {});
        void refreshGroupsDirectory();
      }
      setSettingsOpen(true);
      return true;
    }
    if (z !== previousZone && !discardCurrentExtensionDraft()) return false;
    setSettingsOpen(false);
    preloadPlace(z);
    if ((previousZone === "chat" || previousZone === "projects") && activeRef.current) {
      const current = sessionsRef.current.find((candidate) => candidate.id === activeRef.current);
      if (current && sessionPlace(current) === previousZone) {
        rememberedSessionsForSpace(sessionSpaceId(current, spaceDirectoryRef.current))[previousZone] = activeRef.current;
      }
    }
    zoneRef.current = z;
    if (z === "chat" || z === "projects") {
      workbenchPlaceRef.current = z;
      localStorage.setItem("hara.workbench.place", z);
    }
    sessionOpenRequestRef.current += 1;
    setZoneRaw(z);
    setAutoReplay(null);
    localStorage.setItem("hara.zone", z);
    if (z === "chat" || z === "projects") {
      const activeSpaceId = spaceDirectoryRef.current?.activeId ?? "personal";
      const candidateId = rememberedSessionsForSpace(activeSpaceId)[z];
      const candidate = candidateId ? sessionsRef.current.find((session) => session.id === candidateId) : undefined;
      const allowed = candidate
        && sessionPlace(candidate) === z
        && sessionSpaceId(candidate, spaceDirectoryRef.current) === activeSpaceId;
      activeRef.current = allowed ? candidate.id : null;
      setActive(allowed ? candidate.id : null);
    } else {
      activeRef.current = null;
      setActive(null);
    }
    if (z === "office") void refreshArtifacts();
    capabilityCatalogRequestRef.current += 1;
    if (z === "auto" && clientRef.current) {
      void refreshAuto();
      if (autoView === "runs") markAutoSeen();
    }
    return true;
  };

  const openAutomations = (view: AutomationViewId = "tasks"): boolean => {
    if (!setZone("settings")) return false;
    preloadSettingsSection("automations");
    setSetSec("automations");
    setAutoView(view);
    return true;
  };
  const returnToAgentDirectory = (): void => {
    setWorkbenchInboxMode("agents");
    setWorkbenchInboxTarget(null);
    setContactDirectoryOpen(true);
    setQ("");
  };
  const openSidebarSettings = () => {
    if (!setZone("settings")) return;
    setSetSec("lang");
    setSidebarPreferencesOpen(true);
  };

  const push = useCallback(
    (sessionId: string, mut: (items: ConversationItem[]) => ConversationItem[]) => {
      setTranscripts((tr) => {
        const next = { ...tr, [sessionId]: mut(tr[sessionId] ?? []) };
        transcriptsRef.current = next;
        return next;
      });
    },
    [],
  );

  const flushToolOutput = useCallback((sessionId: string) => {
    const pending = pendingToolOutputRef.current[sessionId];
    if (!pending) return;
    window.clearTimeout(pending.timer);
    delete pendingToolOutputRef.current[sessionId];
    push(sessionId, (items) => {
      const last = items[items.length - 1];
      if (last?.kind === "output") {
        return [...items.slice(0, -1), {
          kind: "output", text: `${last.text}\n${pending.text}`, lines: last.lines + pending.lines,
        }];
      }
      return [...items, { kind: "output", text: pending.text, lines: pending.lines }];
    });
  }, [push]);
  const queueToolOutput = useCallback((sessionId: string, text: string) => {
    const pending = pendingToolOutputRef.current[sessionId];
    if (pending) {
      pending.text += `\n${text}`;
      pending.lines += 1;
      return;
    }
    const timer = window.setTimeout(() => flushToolOutput(sessionId), 80);
    pendingToolOutputRef.current[sessionId] = { text, lines: 1, timer };
  }, [flushToolOutput]);

  /** Commit the latest staged composer route only when Serve accepts it between turns.
   *  One in-flight loop owns each session: if the user changes their choice while an RPC is running,
   *  the loop re-reads the newer revision before allowing the next send. */
  const flushStagedModelChange = useCallback((sessionId: string): Promise<ModelChangeFlushResult> => {
    const existing = stagedModelChangeFlushesRef.current[sessionId];
    if (existing) return existing;

    const run = async (): Promise<ModelChangeFlushResult> => {
      let applied = false;
      nextRevision: while (true) {
        const staged = stagedModelChangesRef.current[sessionId];
        if (!staged) return applied ? "applied" : "none";
        const client = clientRef.current;
        if (!client?.connected) return "deferred";

        let result: Awaited<ReturnType<HaraClient["setSessionModel"]>> | null = null;
        for (let attempt = 0; result === null; attempt += 1) {
          try {
            result = await client.setSessionModel(
              sessionId,
              staged.model,
              staged.effort || undefined,
            );
          } catch (error: any) {
            if (error?.code !== SERVER_BUSY) {
              if (stagedModelChangesRef.current[sessionId]?.revision !== staged.revision) {
                continue nextRevision;
              }
              clearStagedModelChange(sessionId, staged.revision);
              push(sessionId, (items) => [...items, {
                kind: "notice",
                text: locale === "zh"
                  ? `模型或思考模式切换失败：${error?.message ?? error}`
                  : `Model or thinking mode switch failed: ${error?.message ?? error}`,
              }]);
              return "failed";
            }
            const delay = MODEL_CHANGE_BUSY_RETRY_DELAYS_MS[attempt];
            if (delay === undefined) {
              if (stagedModelChangesRef.current[sessionId]?.revision !== staged.revision) {
                continue nextRevision;
              }
              return "deferred";
            }
            await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
          }
        }

        if (clientRef.current !== client) return "deferred";
        setSessions((list) => {
          const next = list.map((session) => (
            session.id === sessionId ? { ...session, model: result.model } : session
          ));
          sessionsRef.current = next;
          return next;
        });
        setSessEffort((current) => ({ ...current, [sessionId]: result.effort ?? "" }));
        clearStagedModelChange(sessionId, staged.revision);
        applied = true;

        // A newer click may have replaced this revision while Serve rebuilt the provider. Keep the
        // optimistic badge stable and refresh authoritative capabilities only after the latest wins.
        if (!stagedModelChangesRef.current[sessionId] && activeRef.current === sessionId) {
          await refreshModelInfo({ sessionId }).catch(() => {});
        }
      }
    };

    const task = run().finally(() => {
      if (stagedModelChangeFlushesRef.current[sessionId] === task) {
        delete stagedModelChangeFlushesRef.current[sessionId];
      }
    });
    stagedModelChangeFlushesRef.current[sessionId] = task;
    return task;
  }, [clearStagedModelChange, locale, push, refreshModelInfo]);

  const nextPendingInputId = useCallback(
    () => `pending-${Date.now()}-${++pendingInputSequenceRef.current}`,
    [],
  );

  const resolvePendingUser = useCallback((
    sessionId: string,
    pendingId: string,
    accepted: boolean,
  ) => {
    push(sessionId, (items) => resolveOptimisticUser(items, pendingId, accepted));
  }, [push]);

  const enqueueInput = useCallback((
    sessionId: string,
    input: QueuedInput,
    position: "front" | "back" = "back",
  ) => {
    setQueue((queues) => {
      const current = queues[sessionId] ?? [];
      const next = {
        ...queues,
        [sessionId]: position === "front" ? [input, ...current] : [...current, input],
      };
      queueRef.current = next;
      return next;
    });
  }, []);

  const cancelQueuedInput = useCallback((sessionId: string, index: number) => {
    const current = queueRef.current[sessionId] ?? [];
    const removed = current[index];
    if (!removed) return;
    const next = {
      ...queueRef.current,
      [sessionId]: current.filter((_, queuedIndex) => queuedIndex !== index),
    };
    queueRef.current = next;
    setQueue(next);
    if (removed.recorded) {
      push(sessionId, (items) => [...resolveOptimisticUser(items, removed.id, false), {
        kind: "notice",
        text: locale === "zh" ? "已取消尚未执行的补充消息。" : "Canceled the queued follow-up before it ran.",
      }]);
    }
  }, [locale, push]);

  const sendText = useCallback(
    async (
      sessionId: string,
      text: string,
      attachments?: ComposerAttachment[],
      options?: {
        recordUser?: boolean;
        requeueFrontOnBusy?: boolean;
        pendingId?: string;
        wireText?: string;
        commandId?: string;
      },
    ): Promise<"started" | "steered" | "queued" | "failed"> => {
      const c = clientRef.current;
      if (!c?.connected) throw new Error("Hara engine is not connected");
      if (readOnlySessionsRef.current[sessionId]) {
        throw new Error(
          locale === "zh"
            ? "当前仅查看本地历史。请选择另一条可用连接并携带上下文继续。"
            : "This is a local read-only replay. Choose another available connection and continue with copied context.",
        );
      }
      if (attachments?.length && !c.supportsFeature("composer.attachments.v1")) {
        throw new Error(
          locale === "zh"
            ? "当前 Hara 引擎版本不支持安全附件，请先更新 Hara Desktop。"
            : "This Hara engine cannot send safe attachments. Update Hara Desktop first.",
        );
      }
      const wireText = options?.wireText ?? textWithActiveWorkObject(sessionId, text);
      const atomicSubmit = c.supports("session.submit");
      // A queued or freshly submitted turn must never overtake the user's staged model choice.
      // Serve remains authoritative and revalidates the model, effort, organization, and history.
      const modelChange = await flushStagedModelChange(sessionId);
      if (modelChange === "deferred" && !atomicSubmit) {
        throw new Error(
          locale === "zh"
            ? "所选模型或思考模式尚未应用；Hara 引擎仍在结束上一轮，请稍后重试。"
            : "The selected model or thinking mode is not applied yet. The previous turn is still finishing; try again shortly.",
        );
      }
      if (modelChange === "failed") {
        throw new Error(
          locale === "zh"
            ? "所选模型或思考模式无法应用。请查看会话提示后重新选择。"
            : "The selected model or thinking mode could not be applied. Review the conversation notice and choose again.",
        );
      }
      // A staged route belongs to the next fresh turn. Core checks both strict idle admission and the
      // expected provider configuration, closing the boundary where the old turn ends between RPCs.
      let pendingModelRoute = modelChange === "deferred"
        ? stagedModelChangesRef.current[sessionId]
        : undefined;
      let atomicSubmitMode: SessionSubmitMode = pendingModelRoute ? "start_if_idle" : "start_or_steer";
      const pendingId = options?.pendingId ?? nextPendingInputId();
      let commandId = c.supportsFeature("sessions.command-idempotency.v1")
        ? options?.commandId ?? createRpcCommandId()
        : undefined;
      const nextLogicalAttempt = () => {
        if (commandId) commandId = createRpcCommandId();
      };
      if (options?.recordUser !== false) {
        push(sessionId, (items) => [...items, {
          kind: "user",
          text,
          ...(attachments?.length
            ? {
                attachments: attachments.map((attachment) => ({
                  kind: attachment.kind,
                  name: attachment.name,
                })),
              }
            : {}),
          pendingId,
        }]);
      }
      if (personalLocalSurfaceSession(sessionId)) {
        presentationSurfaceTurnsRef.current[sessionId] = {
          startedAt: Date.now(),
          surfaceOffered: false,
          baselineRevisionIds: new Set(
            artifactsRef.current && artifactsRef.current !== "old-server"
              ? artifactsRef.current.artifacts.map((artifact) => artifact.currentRevisionId)
              : [],
          ),
        };
      } else {
        delete presentationSurfaceTurnsRef.current[sessionId];
      }
      setSessionBusy(sessionId, true);
      let busyAttempt = 0;
      const clearPendingDispatch = () => {
        if (pendingSendDispatchesRef.current[sessionId]?.pendingId === pendingId) {
          delete pendingSendDispatchesRef.current[sessionId];
        }
      };
      while (true) {
        pendingSendDispatchesRef.current[sessionId] = {
          pendingId,
          ...(commandId ? { commandId } : {}),
        };
        try {
          const attachmentIntents: SessionAttachmentIntent[] | undefined = attachments?.map(
            ({ id, name: _name, byteSize: _byteSize, ...attachment }) => ({
              ...attachment,
              clientId: id,
            }),
          );
          const submission = atomicSubmit
            ? await c.submit(sessionId, wireText, attachmentIntents, {
                mode: atomicSubmitMode,
                ...(pendingModelRoute
                  ? {
                      expectedModel: pendingModelRoute.model,
                      expectedEffort: pendingModelRoute.effort,
                    }
                  : {}),
                ...(commandId ? { commandId } : {}),
              })
            : await c.send(sessionId, wireText, attachmentIntents, commandId);
          if ("submission" in submission && submission.submission === "not_submitted") {
            if (submission.reason === "empty_input") {
              throw new Error(
                locale === "zh"
                  ? "请输入消息或添加至少一个附件。"
                : "Enter a message or add at least one attachment.",
              );
            }
            const localTurnId = activeTurnsRef.current[sessionId];
            const localTaskState = taskStatesRef.current[sessionId];
            const reportedTurnStillLive = Boolean(
              submission.activeTurnId
              && (
                localTurnId === submission.activeTurnId
                || (
                  localTaskState?.turnId === submission.activeTurnId
                  && taskStateIsLive(localTaskState.state)
                )
              ),
            );
            if (submission.reason === "configuration_mismatch" && !submission.activeTurnId) {
              const refreshedModel = await flushStagedModelChange(sessionId);
              if (refreshedModel === "failed") {
                throw new Error(
                  locale === "zh"
                    ? "所选模型或思考模式无法应用。请查看会话提示后重新选择。"
                    : "The selected model or thinking mode could not be applied. Review the conversation notice and choose again.",
                );
              }
              pendingModelRoute = refreshedModel === "deferred"
                ? stagedModelChangesRef.current[sessionId]
                : undefined;
              atomicSubmitMode = pendingModelRoute ? "start_if_idle" : "start_or_steer";
            }
            if ((!submission.activeTurnId || !reportedTurnStillLive) && busyAttempt < BUSY_SEND_RETRIES) {
              busyAttempt += 1;
              nextLogicalAttempt();
              await new Promise<void>((resolve) => window.setTimeout(resolve, busyAttempt * 120));
              continue;
            }
            clearPendingDispatch();
            enqueueInput(
              sessionId,
              {
                id: pendingId,
                text,
                wireText,
                ...(attachments?.length ? { attachments } : {}),
                recorded: true,
              },
              options?.requeueFrontOnBusy ? "front" : "back",
            );
            // A turn_end can overtake the rejection response on the socket. Only wait for another
            // turn_end when Desktop still observes that exact turn; otherwise leave an explicit Retry.
            const live = reportedTurnStillLive;
            if (!live) {
              setSessionBusy(sessionId, false);
            }
            return "queued";
          }
          clearPendingDispatch();
          resolvePendingUser(sessionId, pendingId, true);
          if ("submission" in submission && submission.submission === "steered") {
            return "steered";
          }
          interruptedSessionsRef.current.delete(sessionId);
          // the first turn sets the server-side derived title — refresh so the sidebar shows it now
          void c.listSessions().then((l) => setSessions(l.sessions)).catch(() => {});
          return "started";
        } catch (e: any) {
          const interrupted = interruptedSessionsRef.current.delete(sessionId);
          if (e?.code === SERVER_BUSY && !interrupted) {
            let turnId = activeTurnsRef.current[sessionId];
            let taskState = taskStatesRef.current[sessionId];
            let live = !!turnId || (taskState ? taskStateIsLive(taskState.state) : false);
            if (!live && busyAttempt < BUSY_SEND_RETRIES) {
              // Provider reconfiguration and turn-start delivery can briefly set BUSY before a lifecycle
              // identity is observable. Retry only within this hard bound; never leave the UI spinning forever.
              busyAttempt += 1;
              await new Promise<void>((resolve) => window.setTimeout(resolve, busyAttempt * 120));
              turnId = activeTurnsRef.current[sessionId];
              taskState = taskStatesRef.current[sessionId];
              live = !!turnId || (taskState ? taskStateIsLive(taskState.state) : false);
              if (!live) {
                nextLogicalAttempt();
                continue;
              }
            }
            if (!attachments?.length && turnId && c.supports("session.steer")) {
              // The attempted session.send did not start a turn. A following turn_end belongs to the
              // existing turn and must never acknowledge this optimistic message.
              clearPendingDispatch();
              try {
                const steerCommandId = commandId ? createRpcCommandId() : undefined;
                await c.steer(sessionId, wireText, turnId, steerCommandId);
                resolvePendingUser(sessionId, pendingId, true);
                return "steered";
              } catch (steerError: any) {
                if (steerError?.code !== SERVER_BUSY) {
                  const recovery = companyAccessRecoveryMessage(steerError, locale);
                  if (recovery) quarantineCompanySession(sessionId, recovery);
                  resolvePendingUser(sessionId, pendingId, false);
                  push(sessionId, (items) => [...items, {
                    kind: "notice",
                    text: recovery ?? rpcTurnFailureMessage(steerError, locale)!,
                  }]);
                  setSessionBusy(sessionId, false);
                  return "failed";
                }
                const currentTurnId = activeTurnsRef.current[sessionId];
                const currentState = taskStatesRef.current[sessionId];
                live = !!currentTurnId || (
                  currentState ? taskStateIsLive(currentState.state) : false
                );
                if (!live) {
                  busyAttempt = 0;
                  nextLogicalAttempt();
                  continue;
                }
              }
            }
            // A real live turn will auto-dispatch on turn_end. If BUSY had no observable task after the
            // bounded retries, keep the exact input visible but release the false busy state so Retry works.
            clearPendingDispatch();
            enqueueInput(
              sessionId,
              {
                id: pendingId,
                text,
                wireText,
                ...(attachments?.length ? { attachments } : {}),
                recorded: true,
              },
              options?.requeueFrontOnBusy ? "front" : "back",
            );
            if (!live) {
              setSessionBusy(sessionId, false);
            }
            return "queued";
          }
          if (sessionCommandOutcomeUnknown(c, e)) {
            clearPendingDispatch();
            // A live transport can still return outcome-unknown when the provider finished but its receipt
            // did not. Force the visible Retry through session.resume so Core can reconcile the write-ahead
            // marker before this exact UUID is considered again.
            attachedSessionsRef.current.delete(sessionId);
            const stillRecorded = (transcriptsRef.current[sessionId] ?? []).some(
              (item) => item.kind === "user" && item.pendingId === pendingId,
            );
            enqueueInput(sessionId, {
              id: pendingId,
              text,
              wireText,
              ...(attachments?.length ? { attachments } : {}),
              ...(stillRecorded ? { recorded: true } : {}),
              ...(commandId ? { commandId } : {}),
            }, "front");
            setSessionBusy(sessionId, false);
            return "queued";
          }
          const dispatch = pendingSendDispatchesRef.current[sessionId];
          const persisted = dispatch?.pendingId === pendingId && dispatch.completed === true;
          const failureNotified = persisted && dispatch?.failureNotified === true;
          clearPendingDispatch();
          // A missing terminal event is not proof of rejection or admission. Keep the local input
          // pending (not rewindable), without retrying it or falsely acknowledging server history.
          if (persisted) resolvePendingUser(sessionId, pendingId, true);
          const recovery = companyAccessRecoveryMessage(e, locale);
          if (recovery) quarantineCompanySession(sessionId, recovery);
          const failureMessage = rpcTurnFailureMessage(e, locale, failureNotified);
          if (failureMessage) {
            push(sessionId, (items) => [...items, {
              kind: "notice",
              text: recovery ?? failureMessage,
            }]);
          }
          setSessionBusy(sessionId, false);
          return persisted ? "started" : "failed";
        }
      }
    },
    [enqueueInput, flushStagedModelChange, locale, nextPendingInputId, personalLocalSurfaceSession, push, quarantineCompanySession, resolvePendingUser, setSessionBusy, textWithActiveWorkObject],
  );

  const retryQueuedInput = useCallback(async (sessionId: string, index: number) => {
    if (busyRef.current[sessionId]) return;
    const current = queueRef.current[sessionId] ?? [];
    const retry = current[index];
    if (!retry) return;
    const retryKey = `${sessionId}:${retry.id}`;
    if (retryingQueuedInputsRef.current.has(retryKey)) return;
    retryingQueuedInputsRef.current.add(retryKey);
    const c = clientRef.current;
    try {
      if (!c) throw new Error("Hara engine is not connected");
      if (!attachedSessionsRef.current.has(sessionId)) {
        // A reconnect invalidates every live serve attachment. Keep the queue item until resume has
        // succeeded so NO_SESSION can never turn a visible retry into dropped work.
        const submittedRevision = taskApprovalRevisionClock.capture(sessionId);
        const resumed = await c.resumeSession(sessionId, defaultApproval || undefined);
        if (clientRef.current !== c) throw new Error("Hara engine reconnected; retry the message again");
        attachedSessionsRef.current.add(sessionId);
        rememberSessionApproval(sessionId, resumed.approval);
        hydrateLegacyTaskState(c, sessionId, resumed.task);
        if (supportsTaskApprovals(c)) {
          setTaskApprovalStates((states) => projectTaskApprovalReceipt(states, sessionId, resumed.taskApprovalState,
            submittedRevision, taskApprovalRevisionClock.current(sessionId)));
        }
        const currentTranscripts = transcriptsRef.current;
        const nextTranscripts = {
          ...currentTranscripts,
          [sessionId]: restoreSessionApprovals(
            restoreAuthoritativeConversation(conversationHistory(resumed.history), currentTranscripts[sessionId] ?? []),
            sessionId, taskStatesRef.current[sessionId], resumed.pendingApprovals,
            { sessionId, items: currentTranscripts[sessionId] ?? [] },
          ),
        };
        transcriptsRef.current = nextTranscripts;
        setTranscripts(nextTranscripts);
      }
      const latest = queueRef.current[sessionId] ?? [];
      const retryIndex = latest.findIndex((item) => item.id === retry.id);
      if (retryIndex < 0) return;
      const next = {
        ...queueRef.current,
        [sessionId]: latest.filter((_, queuedIndex) => queuedIndex !== retryIndex),
      };
      queueRef.current = next;
      setQueue(next);
      const outcome = await sendText(
        sessionId,
        retry.text,
        retry.attachments,
        {
          recordUser: retry.recorded !== true,
          pendingId: retry.id,
          wireText: retry.wireText,
          commandId: retry.commandId,
        },
      );
      if (retry.commandId && outcome !== "queued" && clientRef.current === c) {
        const submittedRevision = taskApprovalRevisionClock.capture(sessionId);
        const recovered = await c.resumeSession(sessionId, defaultApproval || undefined);
        if (clientRef.current !== c) throw new Error("Hara engine reconnected while reconciling the retry");
        hydrateLegacyTaskState(c, sessionId, recovered.task);
        if (supportsTaskApprovals(c)) {
          setTaskApprovalStates((states) => projectTaskApprovalReceipt(states, sessionId, recovered.taskApprovalState,
            submittedRevision, taskApprovalRevisionClock.current(sessionId)));
        }
        const currentTranscripts = transcriptsRef.current;
        const nextTranscripts = {
          ...currentTranscripts,
          [sessionId]: restoreSessionApprovals(
            restoreAuthoritativeConversation(conversationHistory(recovered.history), currentTranscripts[sessionId] ?? []),
            sessionId, taskStatesRef.current[sessionId], recovered.pendingApprovals,
            { sessionId, items: currentTranscripts[sessionId] ?? [] },
          ),
        };
        transcriptsRef.current = nextTranscripts;
        setTranscripts(nextTranscripts);
      }
    } catch (error: any) {
      push(sessionId, (items) => [...items, {
        kind: "notice",
        text: `retry: ${error?.message ?? error}`,
      }]);
    } finally {
      retryingQueuedInputsRef.current.delete(retryKey);
    }
  }, [defaultApproval, hydrateLegacyTaskState, push, rememberSessionApproval, sendText, taskApprovalRevisionClock]);

  /** Submit against the authoritative execution plane. New engines own start-or-steer routing in one
   * ordered call; this renderer-side branch remains only for compatibility with older bundled engines. */
  const submitSessionText = useCallback(
    async (sessionId: string, text: string): Promise<"sent" | "steered" | "queued"> => {
      const c = clientRef.current;
      if (!c) throw new Error("Hara engine is not connected");
      if (
        modelInfoScope === sessionId
        && modelInfo?.currentAvailable === false
        && !stagedModelChangesRef.current[sessionId]
      ) {
        throw new Error(locale === "zh"
          ? `当前会话模型 ${modelInfo.current} 已不在此连接的授权目录中，请先切换模型。`
          : `The current model ${modelInfo.current} is no longer authorized for this connection. Choose another model before sending.`);
      }
      const wireText = textWithActiveWorkObject(sessionId, text);
      if (c.supports("session.submit")) {
        const submission = await sendText(sessionId, text, undefined, { wireText });
        if (submission === "steered") return "steered";
        if (submission === "queued" || submission === "failed") return "queued";
        return "sent";
      }
      const state = taskStatesRef.current[sessionId];
      const turnId = state?.taskStatus === "running"
        ? state.turnId
        : activeTurnsRef.current[sessionId];
      let live = busyRef.current[sessionId] || (
        state ? taskStateIsLive(state.state) : false
      );
      if (live && turnId && c.supports("session.steer")) {
        try {
          await c.steer(sessionId, wireText, turnId);
          push(sessionId, (items) => [...items, { kind: "user", text }]);
          return "steered";
        } catch (error: any) {
          if (error?.code !== SERVER_BUSY) throw error;
          // The turn may have ended and emitted its sole queue-drain event before this rejection arrived.
          // Re-read the synchronous execution refs: a finished turn must receive a fresh send now.
          const currentTurnId = activeTurnsRef.current[sessionId];
          const currentState = taskStatesRef.current[sessionId];
          live = !!currentTurnId || (currentState ? taskStateIsLive(currentState.state) : false);
          if (!live) {
            await sendText(sessionId, text, undefined, { wireText });
            return "sent";
          }
        }
      }
      if (live) {
        const pendingId = nextPendingInputId();
        push(sessionId, (items) => [...items, { kind: "user", text, pendingId }]);
        enqueueInput(sessionId, { id: pendingId, text, wireText, recorded: true });
        return "queued";
      }
      await sendText(sessionId, text, undefined, { wireText });
      return "sent";
    },
    [enqueueInput, locale, modelInfo, modelInfoScope, nextPendingInputId, push, sendText, textWithActiveWorkObject],
  );

  /** Recover only a native revision authored by this exact session/turn window. This is a typed
   * compatibility path for old engines or a lost notification; assistant prose and exported PPTX
   * paths are deliberately ignored because neither proves an editable Hara Presentation exists. */
  const recoverPresentationSurface = useCallback(async (
    sessionId: string,
    startedAt: number,
    baselineRevisionIds: ReadonlySet<string>,
  ): Promise<void> => {
    let scope = capturePersonalLocalSurfaceScope(sessionId);
    if (!scope) return;
    let client = scope.client;
    try {
      if (!supportsNativePresentationWorkspace(client)) {
        const upgraded = await ensurePresentationWorkspaceRef.current();
        if (!upgraded) return;
        scope = capturePersonalLocalSurfaceScope(sessionId);
        if (!scope || !supportsNativePresentationWorkspace(scope.client)) return;
        client = scope.client;
      }
      const recoveryClient = client;
      const recoveryScope = scope;
      const listed = await recoveryClient.listArtifacts();
      if (!listed || !personalLocalSurfaceScopeIsCurrent(recoveryScope)) return;
      const candidates = listed.artifacts.filter((artifact) =>
        artifact.kind === "presentation"
        && artifact.extension === ".hpres"
        && artifact.mediaType === "application/vnd.nanhara.presentation+json"
        && !baselineRevisionIds.has(artifact.currentRevisionId)
      );
      const matches = (await Promise.all(candidates.map(async (artifact) => {
        try {
          if (!personalLocalSurfaceScopeIsCurrent(recoveryScope)) return null;
          const revisions = await recoveryClient.listArtifactRevisions(artifact.artifactId);
          if (!personalLocalSurfaceScopeIsCurrent(recoveryScope)) return null;
          const revision = nativePresentationRevisionFromTurn(
            artifact,
            revisions.revisions,
            sessionId,
            startedAt,
          );
          return revision ? { artifact, revision } : null;
        } catch {
          return null;
        }
      }))).filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null)
        .sort((left, right) => left.revision.createdAt.localeCompare(right.revision.createdAt));
      const latest = matches[matches.length - 1];
      if (!latest || !personalLocalSurfaceScopeIsCurrent(recoveryScope)) return;
      handleEventRef.current({
        method: "event.surface",
        sessionId,
        kind: "presentation",
        title: latest.artifact.title,
        resource: {
          type: "artifact",
          artifactId: latest.artifact.artifactId,
          revisionId: latest.revision.revisionId,
        },
      });
    } catch {
      // A later Office refresh remains available; never infer UI success after a failed recovery read.
    }
  }, [capturePersonalLocalSurfaceScope, personalLocalSurfaceScopeIsCurrent]);

  const handleEvent = useCallback(
    (e: ServerEvent) => {
      // Preserve protocol order while coalescing bursts of raw stdout into one renderer update.
      if ((e.method !== "event.notice" || e.category !== "output") && "sessionId" in e) {
        flushToolOutput(e.sessionId);
      }
      switch (e.method) {
        case "event.session_changed":
          // Internal Agent routing can create a new execution segment without a Desktop RPC initiating
          // it. Refresh the contact projection so the stable Agent row immediately points at that segment.
          void refreshSessionsRef.current().catch(() => {});
          break;
        case "event.turn_start":
          if (personalLocalSurfaceSession(e.sessionId)) {
            presentationSurfaceTurnsRef.current[e.sessionId] = {
              startedAt: presentationSurfaceTurnsRef.current[e.sessionId]?.startedAt ?? Date.now(),
              surfaceOffered: false,
              baselineRevisionIds: presentationSurfaceTurnsRef.current[e.sessionId]?.baselineRevisionIds ?? new Set(),
            };
          } else {
            delete presentationSurfaceTurnsRef.current[e.sessionId];
          }
          if (e.turnId) {
            activeTurnsRef.current[e.sessionId] = e.turnId;
            const dispatch = pendingSendDispatchesRef.current[e.sessionId];
            if (dispatch && !dispatch.turnId) dispatch.turnId = e.turnId;
          }
          setSessionBusy(e.sessionId, true);
          break;
        case "event.task_state": {
          if (!taskLifecycleIsNewer(taskStatesRef.current[e.sessionId], e)) break;
          const nextTaskStates = { ...taskStatesRef.current, [e.sessionId]: e };
          taskStatesRef.current = nextTaskStates;
          setTaskStates(nextTaskStates);
          const live = taskStateIsLive(e.state);
          if (live) activeTurnsRef.current[e.sessionId] = e.turnId;
          else delete activeTurnsRef.current[e.sessionId];
          setSessionBusy(e.sessionId, live);
          if (!live) void flushStagedModelChange(e.sessionId);
          if (!live) {
            taskApprovalRevisionClock.advance(e.sessionId);
            setTaskApprovalStates((current) => terminalTaskApprovalState(current, e.sessionId));
          }
          break;
        }
        case "event.task_approval_state":
          if (supportsTaskApprovals(clientRef.current)) {
            taskApprovalRevisionClock.advance(e.sessionId);
            setTaskApprovalStates((current) => projectTaskApprovalState(current, e.sessionId, e));
          }
          break;
        case "event.text":
          push(e.sessionId, (items) => {
            const last = items[items.length - 1];
            if (last?.kind === "text") return [...items.slice(0, -1), { kind: "text", text: last.text + e.delta }];
            return [...items, { kind: "text", text: e.delta }];
          });
          break;
        case "event.reasoning":
          // Older Serve versions may still emit provider reasoning. Treat it only as liveness; private
          // reasoning must never enter renderer transcript state or a user-expandable execution log.
          break;
        case "event.tool":
          push(e.sessionId, (items) => [...items, { kind: "tool", name: e.name, preview: plain(e.preview) }]);
          break;
        case "event.notice":
          if (e.category === "output") queueToolOutput(e.sessionId, plain(e.text));
          else push(e.sessionId, (items) => [...items, { kind: "notice", text: plain(e.text) }]);
          break;
        case "event.diff":
          push(e.sessionId, (items) => [...items, { kind: "diff", text: plain(e.text) }]);
          {
            const session = sessionsRef.current.find((candidate) => candidate.id === e.sessionId);
            const place = session ? sessionPlace(session) : null;
            if (session && (place === "chat" || place === "projects")) {
              const owner: SessionExtensionOwner = {
                place,
                sessionId: session.id,
                cwd: session.cwd,
              };
              const context: ExtensionContext = { place, sessionId: session.id };
              const visibleExtension = activeExtensionTabForContext(extensionDockStateRef.current, context);
              const foreground = activeRef.current === session.id
                && zoneRef.current === place
                && visibleExtension?.dirty !== true;
              const review: ReviewExtension = {
                type: "review",
                id: reviewTabId(session.id),
                title: locale === "zh" ? "代码检查" : "Review",
                surfaceKind: "review",
                owner,
                mode: "docked",
                diff: plain(e.text).slice(-300_000),
              };
              warmModule(Promise.all([loadExtensionDock(), loadWorkbenchToolSurface()]));
              offerExtensionTab(review, foreground);
            }
          }
          break;
        case "event.surface": {
          const session = sessionsRef.current.find((candidate) => candidate.id === e.sessionId);
          const place = session ? sessionPlace(session) : null;
          if (!session || (place !== "chat" && place !== "projects")) break;
          const artifactScope = e.resource?.type === "artifact"
            ? capturePersonalLocalSurfaceScope(e.sessionId)
            : null;
          if (e.resource?.type === "artifact" && !artifactScope) {
            delete presentationSurfaceTurnsRef.current[e.sessionId];
            break;
          }
          const surfaceTurn = presentationSurfaceTurnsRef.current[e.sessionId];
          if (surfaceTurn && e.kind === "presentation" && e.resource?.type === "artifact") {
            surfaceTurn.surfaceOffered = true;
          }
          const owner: SessionExtensionOwner = {
            place,
            sessionId: session.id,
            cwd: session.cwd,
          };
          const ownerContext: ExtensionContext = { place, sessionId: session.id };
          const ownerContextKey = extensionContextKey(ownerContext);
          const dockHidden = !!ownerContextKey && hiddenExtensionContextsRef.current.has(ownerContextKey);
          const visibleExtension = activeExtensionTabForContext(extensionDockStateRef.current, ownerContext);
          const sessionForeground = activeRef.current === session.id && zoneRef.current === place;
          const foreground = sessionForeground && !dockHidden && visibleExtension?.dirty !== true;
          if (e.resource?.type === "url") {
            if (e.kind !== "browser") break;
            const tab = webPreviewExtensionFor(e.resource.url, e.title, owner);
            if (!tab) {
              push(e.sessionId, (items) => [...items, {
                kind: "notice",
                text: locale === "zh"
                  ? "已拒绝不安全的网页预览地址；只允许带明确端口的 localhost HTTP 服务。"
                  : "Unsafe web preview rejected. Only localhost HTTP services with an explicit port are allowed.",
              }]);
              break;
            }
            warmModule(loadExtensionDock());
            offerExtensionTab(tab, foreground);
            if (foreground) setExtensionLoading(true);
            else if (sessionForeground) {
              push(e.sessionId, (items) => [...items, {
                kind: "notice",
                text: locale === "zh"
                  ? dockHidden
                    ? "网页预览已生成并加入右侧标签；扩展屏保持收起，显示后再加载。"
                    : "网页预览已加入右侧后台标签；请先保存或放弃当前演示文稿的更改，再打开加载。"
                  : dockHidden
                    ? "The web preview was added to a right-side tab. The Dock remains collapsed and will load it when shown."
                    : "The web preview was added to a background tab. Save or discard the current presentation changes before loading it.",
              }]);
            } else setUnread((current) => ({ ...current, [session.id]: true }));
            break;
          }
          if (
            e.resource?.type !== "artifact"
            || !artifactScope
            || !isArtifactSurfaceKind(e.kind)
            || !safeSurfaceOpaqueId(e.resource.artifactId)
            || !safeSurfaceOpaqueId(e.resource.revisionId)
          ) break;
          const artifactResource = e.resource;
          const artifactOwner: ArtifactExtension["owner"] = {
            ...owner,
            artifactId: artifactResource.artifactId,
            revisionId: artifactResource.revisionId,
          };
          const offered: ArtifactExtension = {
            type: "artifact",
            id: artifactExtensionTabId(artifactResource.artifactId, artifactOwner),
            title: safeSurfaceTitle(e.title, locale === "zh" ? "交付物" : "Artifact"),
            surfaceKind: e.kind,
            owner: artifactOwner,
            mode: "docked",
          };
          if (visibleExtension?.dirty && visibleExtension.id === offered.id) {
            push(e.sessionId, (items) => [...items, {
              kind: "notice",
              text: locale === "zh"
                ? "这份演示文稿已有新的版本，但当前标签还有未保存更改。Hara 保留了你的草稿；保存时若版本冲突，请重新打开最新版后再应用更改。"
                : "A newer revision exists, but this tab has unsaved changes. Hara kept your draft; if save conflicts, reopen the latest revision and reapply the change.",
            }]);
            void refreshArtifacts();
            break;
          }
          warmModule(Promise.all([loadArtifactWorkbench(), loadPresentationWorkbench(), loadExtensionDock()]));
          offerExtensionTab(offered, foreground);
          void refreshArtifacts();
          if (!foreground) {
            if (sessionForeground) {
              push(e.sessionId, (items) => [...items, {
                kind: "notice",
                text: locale === "zh"
                  ? dockHidden
                    ? "演示文稿已创建并加入右侧标签；扩展屏保持收起，显示后再加载精确版本。"
                    : "演示文稿已创建并加入右侧后台标签；请先保存或放弃当前更改，再打开加载精确版本。"
                  : dockHidden
                    ? "The presentation was created and added to a right-side tab. The Dock remains collapsed and will load the exact revision when shown."
                    : "The presentation was created and added to a background tab. Save or discard the current changes before loading the exact revision.",
              }]);
            } else setUnread((current) => ({ ...current, [session.id]: true }));
            break;
          }
          const client = clientRef.current;
          if (!client) break;
          const requestId = ++artifactOpenRequestRef.current;
          setArtifactBusy("open");
          setErr("");
          if (e.kind === "presentation") {
            push(e.sessionId, (items) => [...items, {
              kind: "notice",
              text: locale === "zh"
                ? "演示文稿已创建，Desktop 正在加载本轮生成的精确版本…"
                : "Presentation created. Desktop is loading the exact revision from this turn…",
            }]);
          }
          void (async () => {
            try {
              const [revisionResult, list, presentationSurface, generic] = await Promise.all([
                client.listArtifactRevisions(artifactResource.artifactId),
                client.listArtifacts(),
                e.kind === "presentation"
                  ? loadPresentationSurface(
                      client,
                      artifactResource.artifactId,
                      artifactResource.revisionId,
                    )
                  : Promise.resolve(null),
                e.kind === "presentation"
                  ? Promise.resolve(null)
                  : client.getArtifact(artifactResource.artifactId),
              ]);
              const presentation = presentationSurface?.details ?? null;
              const resolved = presentation ?? generic;
              if (!resolved) throw new Error("visual surface unavailable");
              const preview = presentationSurface?.preview ?? null;
              if (
                requestId !== artifactOpenRequestRef.current
                || !personalLocalSurfaceScopeIsCurrent(artifactScope)
                || activeRef.current !== session.id
                || zoneRef.current !== place
              ) return;
              setArtifacts(list ?? "old-server");
              setActiveArtifact(resolved);
              setActivePresentation(presentation);
              setPresentationPreviewHtml(preview?.html ?? null);
              setArtifactRevisions(revisionResult.revisions);
              setArtifactValidationReport(null);
              setArtifactExportReceipt(null);
              offerExtensionTab(artifactExtensionFor(resolved, owner), true);
              if (presentation) {
                push(e.sessionId, (items) => [...items, {
                  kind: "notice",
                  text: presentationSurface?.recoveredLatest
                    ? makeT(locale)("presentationReloadedLatest")
                    : locale === "zh"
                      ? "Desktop 已加载精确版本，演示文稿现在已在右侧打开。"
                      : "Desktop loaded the exact revision. The presentation is now open on the right.",
                }]);
              }
            } catch (error: any) {
              if (
                requestId === artifactOpenRequestRef.current
                && personalLocalSurfaceScopeIsCurrent(artifactScope)
              ) {
                const message = makeT(locale)(presentationErrorKey(error));
                setErr(message);
                push(e.sessionId, (items) => [...items, {
                  kind: "notice",
                  text: e.kind === "presentation"
                    ? locale === "zh"
                      ? `演示文稿已创建，但右侧预览未能打开：${message}`
                      : `The presentation was created, but its right-side preview could not open: ${message}`
                    : locale === "zh"
                      ? `可视结果已创建，但右侧内容未能打开：${message}`
                      : `The visual result was created, but its right-side content could not open: ${message}`,
                }]);
              }
            } finally {
              if (
                requestId === artifactOpenRequestRef.current
                && personalLocalSurfaceScopeIsCurrent(artifactScope)
              ) setArtifactBusy("");
            }
          })();
          break;
        }
        case "event.turn_end": {
          const typedTask = taskStatesRef.current[e.sessionId];
          if (!terminalTurnIsCurrent(typedTask, e.turnId, activeTurnsRef.current[e.sessionId])) break;
          taskApprovalRevisionClock.advance(e.sessionId);
          setTaskApprovalStates((current) => terminalTaskApprovalState(current, e.sessionId));
          const surfaceTurn = presentationSurfaceTurnsRef.current[e.sessionId];
          delete presentationSurfaceTurnsRef.current[e.sessionId];
          if (surfaceTurn && !surfaceTurn.surfaceOffered && personalLocalSurfaceSession(e.sessionId)) {
            window.setTimeout(
              () => void recoverPresentationSurface(
                e.sessionId,
                surfaceTurn.startedAt,
                surfaceTurn.baselineRevisionIds,
              ),
              0,
            );
          }
          const failureMessage = turnFailureMessage(e.error, e.status, locale);
          const dispatch = pendingSendDispatchesRef.current[e.sessionId];
          if (dispatch?.turnId && e.turnId === dispatch.turnId) {
            dispatch.completed = true;
            dispatch.failureNotified = Boolean(failureMessage);
            resolvePendingUser(e.sessionId, dispatch.pendingId, true);
          }
          delete activeTurnsRef.current[e.sessionId];
          setModelConnectionFailures((current) =>
            updateModelConnectionFailureState(current, e.sessionId, e.error, e.status));
          push(e.sessionId, (items) => [
            ...reconcileTerminalReply(items, e.reply).map((item): ConversationItem =>
              item.kind === "approval" && !item.answered
                ? { ...item, answered: "expired" }
                : item,
            ),
            ...(failureMessage ? [{ kind: "notice" as const, text: failureMessage }] : []),
            { kind: "end", usage: e.usage },
          ]);
          setSessionBusy(e.sessionId, false);
          // A completed agent turn may have created a Presentation through the built-in tool.
          // Refresh the local Office index so the deck appears without reconnecting.
          void refreshArtifacts();
          void flushStagedModelChange(e.sessionId);
          if (e.ctx) setCtxMap((m) => ({ ...m, [e.sessionId]: e.ctx! }));
          const interrupted = interruptedSessionsRef.current.has(e.sessionId);
          const taskFallback = terminalTaskLifecycleFallback(
            typedTask,
            e.turnId,
            terminalTaskState(e.error, e.status, interrupted),
            new Date().toISOString(),
          );
          if (taskFallback) {
            const nextTaskStates = { ...taskStatesRef.current, [e.sessionId]: taskFallback };
            taskStatesRef.current = nextTaskStates;
            setTaskStates((current) => ({ ...current, [e.sessionId]: taskFallback }));
          }
          interruptedSessionsRef.current.delete(e.sessionId);
          // steer queue: auto-dispatch the next queued message for this session
          const pending = queueRef.current[e.sessionId];
          if (pending && pending.length > 0) {
            const [next, ...rest] = pending;
            // Hold the session locally across the short drain handoff. A composer submit that lands
            // in this window must queue behind `next`, never overtake it as a fresh session.send.
            setSessionBusy(e.sessionId, true);
            setQueue((queues) => {
              const updated = { ...queues, [e.sessionId]: rest };
              queueRef.current = updated;
              return updated;
            });
            setTimeout(
              () => void sendText(
                  e.sessionId,
                  next.text,
                  next.attachments,
                  {
                    recordUser: next.recorded !== true,
                    requeueFrontOnBusy: true,
                    pendingId: next.id,
                    wireText: next.wireText,
                    commandId: next.commandId,
                  },
                )
                .catch((error) => {
                  enqueueInput(e.sessionId, next, "front");
                  setSessionBusy(e.sessionId, false);
                  push(e.sessionId, (items) => [...items, {
                    kind: "notice",
                    text: `retry: ${error instanceof Error ? error.message : String(error)}`,
                  }]);
                }),
              50,
            );
          }
          if (e.sessionId !== activeRef.current) {
            const s = sessionsRef.current.find((x) => x.id === e.sessionId);
            const directory = spaceDirectoryRef.current;
            const spaceAvailability = s ? sessionSpaceAvailability(s, directory) : "missing";
            if (spaceAvailability === "current" || spaceAvailability === "switchable") {
              setUnread((u) => ({ ...u, [e.sessionId]: true }));
            }
            if (s && !isAutomated(s) && (spaceAvailability === "current" || spaceAvailability === "switchable")) {
              // Only a positively identified local/manual session gets a Desktop notification. A newly
              // arrived Feishu/WeChat/cron session may finish before session.list refreshes; treating that
              // unknown id as manual duplicates the channel app's own operating-system notification.
              // An old owner absent from the Space switcher cannot be opened, so it must not send an
              // actionable-looking cross-Space completion notice either.
              const sessionSpace = sessionSpaceId(s, directory);
              const currentSpace = directory?.activeId ?? "personal";
              const crossSpace = sessionSpace !== currentSpace;
              const spaceName = directory?.spaces.find((space) => space.id === sessionSpace)?.name
                ?? (sessionSpace === "personal" ? (locale === "zh" ? "个人" : "Personal") : (locale === "zh" ? "其他公司" : "Another company"));
              void isPermissionGranted()
                .then((ok) => ok && sendNotification(crossSpace
                  ? {
                      title: `Hara · ${spaceName}`,
                      body: locale === "zh"
                        ? "另一个空间中的任务已完成。切换到该空间后查看结果。"
                        : "A task finished in another Space. Switch there to view the result.",
                    }
                  : { title: s.title || "Hara", body: (e.reply || "").slice(0, 120) }))
                .catch(() => {});
            }
          }
          break;
        }
        case "approval.request":
          push(e.sessionId, (items) => {
            const approval: ConversationItem = {
              kind: "approval",
              approvalId: e.approvalId,
              question: plain(e.question),
              allowAlways: e.allowAlways === true,
              ...(e.presentation ? { presentation: e.presentation } : {}),
              ...(supportsTaskApprovals(clientRef.current) && e.taskApproval ? {
                taskApproval: e.taskApproval, allowForTask: e.allowForTask === true,
              } : {}),
              ...(e.expiresAt ? { expiresAt: e.expiresAt } : {}),
            };
            return items.some((item) => item.kind === "approval" && item.approvalId === e.approvalId)
              ? items.map((item) => item.kind === "approval" && item.approvalId === e.approvalId
                ? { ...approval, ...(item.answered ? { answered: item.answered } : {}),
                    ...(item.taskApprovalCommandId ? { taskApprovalCommandId: item.taskApprovalCommandId } : {}) } : item)
              : [...items, approval];
          });
          if (e.sessionId !== activeRef.current) {
            const session = sessionsRef.current.find((candidate) => candidate.id === e.sessionId);
            const availability = session ? sessionSpaceAvailability(session, spaceDirectoryRef.current) : "missing";
            if (availability === "current" || availability === "switchable") {
              setUnread((u) => ({ ...u, [e.sessionId]: true }));
            }
          }
          break;
        case "external.event.turn_start":
          externalActiveTurnsRef.current[e.sessionId] = e.turnId;
          setExternalSessionActions((current) => ({ ...current, [e.sessionId]: "turn" }));
          setExternalSessionActivity((current) => {
            const existing = current[e.sessionId] ?? [];
            const last = existing[existing.length - 1];
            const optimisticUser = last?.kind === "user" ? [last] : [];
            return { ...current, [e.sessionId]: optimisticUser };
          });
          setExternalSessionActionErrors((current) => ({ ...current, [e.sessionId]: "" }));
          break;
        case "external.event.text":
          setExternalSessionActivity((current) => {
            const items = current[e.sessionId] ?? [];
            const last = items[items.length - 1];
            if (last?.kind === "text" && last.id === `external-text:${e.turnId}`) {
              return {
                ...current,
                [e.sessionId]: [...items.slice(0, -1), { ...last, text: last.text + e.delta }],
              };
            }
            return {
              ...current,
              [e.sessionId]: [...items, { id: `external-text:${e.turnId}`, kind: "text", text: e.delta }],
            };
          });
          break;
        case "external.event.tool":
          setExternalSessionActivity((current) => ({
            ...current,
            [e.sessionId]: [
              ...(current[e.sessionId] ?? []),
              { id: `external-tool:${e.turnId}:${++externalActivitySequenceRef.current}`, kind: "tool", name: plain(e.name), text: plain(e.preview) },
            ],
          }));
          break;
        case "external.event.notice":
          setExternalSessionActivity((current) => ({
            ...current,
            [e.sessionId]: [
              ...(current[e.sessionId] ?? []),
              { id: `external-notice:${e.turnId}:${++externalActivitySequenceRef.current}`, kind: "notice", text: plain(e.text) },
            ],
          }));
          break;
        case "event.agents_changed":
          if (e.sessionId === activeRef.current) {
            void refreshAgentCatalog({ sessionId: e.sessionId }).catch(() => {});
          }
          break;
        case "agent.approval.request":
          if (supportsAgentDelegatedInteractions(clientRef.current) && e.interactionKind === "agent") {
            setDelegatedApprovals((current) => receiveDelegatedApproval(current, e));
          }
          break;
        case "external.approval.request":
          if (e.parentSessionId !== undefined) {
            if (supportsExternalDelegatedInteractions(clientRef.current)) {
              setDelegatedApprovals((current) => receiveDelegatedApproval(current, e));
            }
            break;
          }
          setExternalSessionApprovals((current) => ({ ...current, [e.sessionId]: {
            approvalId: e.approvalId,
            question: plain(e.question),
            allowAlways: e.allowAlways === true,
          } }));
          break;
        case "agent.approval.resolved":
        case "external.approval.resolved":
          if (e.method === "agent.approval.resolved" ? supportsAgentDelegatedInteractions(clientRef.current)
            : supportsExternalDelegatedInteractions(clientRef.current)) {
            setDelegatedApprovals((current) => resolveDelegatedApproval(current, e));
          }
          break;
        case "agent.question.request":
        case "external.question.request":
          if (e.method === "agent.question.request" ? supportsAgentDelegatedInteractions(clientRef.current) && e.interactionKind === "agent"
            : supportsExternalUserQuestions(clientRef.current)
              && (e.parentSessionId === undefined || supportsExternalDelegatedInteractions(clientRef.current))) {
            setExternalQuestions((current) => receiveExternalQuestion(current, e));
          }
          break;
        case "agent.question.resolved":
        case "external.question.resolved":
          if (e.method === "agent.question.resolved" ? supportsAgentDelegatedInteractions(clientRef.current)
            : supportsExternalUserQuestions(clientRef.current)) {
            setExternalQuestions((current) => resolveExternalQuestion(current, e));
          }
          break;
        case "external.event.turn_end":
          setExternalQuestions((current) => interruptExternalQuestions(current, [e.requestedSessionId, e.sessionId], e.turnId));
          setDelegatedApprovals((current) => interruptDelegatedApprovals(current, [e.requestedSessionId, e.sessionId], e.turnId));
          delete externalActiveTurnsRef.current[e.requestedSessionId];
          delete externalActiveTurnsRef.current[e.sessionId];
          setExternalSessionApprovals((current) => {
            const next = { ...current };
            delete next[e.requestedSessionId];
            return next;
          });
          setExternalSessionActions((current) => {
            const next = { ...current };
            delete next[e.requestedSessionId];
            return next;
          });
          if (e.sessionId === e.requestedSessionId) {
            refreshExternalTranscriptRef.current(e.sessionId);
          } else {
            // A provider-level safety fork changed the opaque id. Refresh metadata before exposing it.
            if (workbenchInboxTargetRef.current?.kind === "external" && workbenchInboxTargetRef.current.id === e.requestedSessionId) {
              setWorkbenchInboxTarget({ kind: "external", id: e.sessionId });
            }
            refreshExternalSessions();
          }
          if (e.error) {
            const externalError = plain(e.error);
            setExternalSessionActionErrors((current) => ({ ...current, [e.requestedSessionId]: externalError }));
          }
          break;
        case "external.event.command_committed":
        case "external.event.command_failed":
          externalCommandRetriesRef.current?.settle(e.commandId);
          break;
      }
    },
    [capturePersonalLocalSurfaceScope, enqueueInput, flushStagedModelChange, flushToolOutput, locale, offerExtensionTab, personalLocalSurfaceScopeIsCurrent, personalLocalSurfaceSession, push, queueToolOutput, recoverPresentationSurface, refreshArtifacts, refreshExternalSessions, resolvePendingUser, sendText, setSessionBusy, taskApprovalRevisionClock],
  );
  handleEventRef.current = handleEvent;

  const clearEngineBoundSurfaces = useCallback((options?: { preserveQueuedInputs?: boolean }) => {
    for (const pending of Object.values(pendingToolOutputRef.current)) window.clearTimeout(pending.timer);
    pendingToolOutputRef.current = {};
    sessionOpenRequestRef.current += 1;
    artifactOpenRequestRef.current += 1;
    // A Space or provider-route transition invalidates every renderer attachment even though the
    // shared Serve transport stays open. Late stream events may repopulate a partial transcript for
    // the old Space; keeping that session marked attached would make openSession trust the partial
    // renderer cache and skip the authoritative history reload when the user returns.
    attachedSessionsRef.current.clear();
    activeRef.current = null;
    sessionsRef.current = [];
    transcriptsRef.current = {};
    readOnlySessionsRef.current = {};
    busyRef.current = {};
    taskStatesRef.current = {};
    if (!options?.preserveQueuedInputs) queueRef.current = {};
    setActive(null);
    setSessions([]);
    setTranscripts({});
    setTaskApprovalStates({});
    taskApprovalStatesRef.current = {};
    taskApprovalRevisionClock.advance();
    setReadOnlySessions({});
    setModelConnectionFailures({});
    setProviderSettingsConnectionFocus(undefined);
    setBusy({});
    setTaskStates({});
    setComposerDrafts({});
    if (!options?.preserveQueuedInputs) setQueue({});
    setUnread({});
    setCtxMap({});
    setAgentCatalog(null);
    setModelInfo(null);
    setModelInfoScope(null);
    setProfileAgentRef(null);
    setDetailsAgentRef(null);
    setContactDirectoryOpen(false);
    setProfileAgentError("");
    setHireAgentOpen(false);
    setHireAgentError("");
    setWorkbenchInboxTarget(null);
    externalSessionsRequestRef.current += 1;
    setExternalSources(null);
    setExternalSessions([]);
    setExternalSessionsError("");
    setExternalSessionsLoading(false);
    externalTranscriptRequestRef.current += 1;
    setExternalTranscript(null);
    setExternalTranscriptLoading(false);
    setExternalSessionActionError("");
    setExternalSessionActionErrors({});
    setExternalSessionActions({});
    setExternalSessionActivity({});
    setExternalSessionApprovals({});
    setExternalQuestions({});
    setDelegatedApprovals({});
    delegatedApprovalsRef.current = {};
    // Keep uncertain receipt intent across reconnects; this bounded ledger stores no question text.
    // Current client/Space/parent checks above submission remain the only routing authority.
    externalQuestionsRef.current = {};
    externalActiveTurnsRef.current = {};
    setAuto(null);
    setAutoUnread(0);
    setAutoReplay(null);
    setArtifacts(null);
    setActiveArtifact(null);
    setActivePresentation(null);
    setPresentationPreviewHtml(null);
    setArtifactRevisions([]);
    setArtifactValidationReport(null);
    setArtifactExportReceipt(null);
    setArtifactBusy("");
    setProjectListState({ spaceId: "", opened: [], hidden: [] });
  }, [taskApprovalRevisionClock]);

  const connect = useCallback(async (expectedPid: number | null = null) => {
    const generation = ++connectGenerationRef.current;
    const stale = () => generation !== connectGenerationRef.current;
    const previous = clientRef.current;
    clientRef.current = null;
    pluginsRef.current = null;
    skillsRef.current = null;
    capabilityCatalogRequestRef.current += 1;
    capabilitySkillsCwdRef.current = undefined;
    setPlugins(null);
    setSkills(null);
    setProjPanels({});
    clearExtensionDock();
    attachedSessionsRef.current.clear();
    pendingSendDispatchesRef.current = {};
    presentationSurfaceTurnsRef.current = {};
    clearStagedModelChanges();
    clearEngineBoundSurfaces({ preserveQueuedInputs: true });
    previous?.close();
    organizationRoutesRequestRef.current += 1;
    setOrganizationRoutes(null);
    spaceDirectoryRequestRef.current += 1;
    spaceDirectoryRef.current = null;
    setSpaceDirectory(null);
    providerRoutesRequestRef.current += 1;
    setProviderRoutes(null);
    groupsDirectoryRequestRef.current += 1;
    groupsRequestGenerationRef.current += 1;
    groupsActivationRequestRef.current += 1;
    dispatchGroups({ type: "reset" });
    setGroupsDirectory({ phase: "idle" });
    setGroupsSwitchingProfileId("");
    setActiveArtifact(null);
    setActivePresentation(null);
    setPresentationPreviewHtml(null);
    setArtifactRevisions([]);
    setArtifactValidationReport(null);
    setArtifactExportReceipt(null);
    setPhase("connecting");
    setErr("");
    let c: HaraClient | null = null;
    try {
      const raw = await invoke<string | null>("read_discovery");
      if (stale()) return;
      if (!raw) {
        setPhase("no-server");
        return;
      }
      const d: Discovery = JSON.parse(raw);
      // A start request may race a stale discovery file left by an earlier Windows process. Only
      // the child we just spawned is allowed to satisfy that startup handshake.
      if (expectedPid !== null && d.pid !== expectedPid) {
        setPhase("no-server");
        return;
      }
      c = new HaraClient();
      c.onEvent = handleEvent;
      c.onClose = () => {
        if (clientRef.current !== c) return;
        clientRef.current = null;
        clearEngineBoundSurfaces();
        if (plannedUpdateRestartRef.current) return;
        pluginsRef.current = null;
        skillsRef.current = null;
        capabilityCatalogRequestRef.current += 1;
        capabilitySkillsCwdRef.current = undefined;
        setPlugins(null);
        setSkills(null);
        setProjPanels({});
        clearExtensionDock();
        activeTurnsRef.current = {};
        presentationSurfaceTurnsRef.current = {};
        attachedSessionsRef.current.clear();
        pendingSendDispatchesRef.current = {};
        clearStagedModelChanges();
        taskStatesRef.current = {};
        organizationRoutesRequestRef.current += 1;
        setOrganizationRoutes(null);
        spaceDirectoryRequestRef.current += 1;
        spaceDirectoryRef.current = null;
        setSpaceDirectory(null);
        providerRoutesRequestRef.current += 1;
        setProviderRoutes(null);
        groupsDirectoryRequestRef.current += 1;
        groupsRequestGenerationRef.current += 1;
        groupsActivationRequestRef.current += 1;
        dispatchGroups({ type: "reset" });
        setGroupsDirectory({ phase: "idle" });
        setGroupsSwitchingProfileId("");
        setTaskStates({});
        busyRef.current = {};
        setBusy({});
        setPhase("lost");
      };
      await c.connect(d.host, d.port);
      if (stale()) {
        c.close();
        return;
      }
      // Initialize may synchronously replay missed events. Publish the negotiated client first so
      // lifecycle reducers feature-detect the new engine instead of taking legacy fallback paths.
      clientRef.current = c;
      const info = await c.initialize(d.token);
      if (stale()) { c.close(); return; }
      // Older running engines can outlive the Desktop upgrade. Stop this retired scene before
      // removing its controls; a failure stays visible rather than leaving hidden automatic replies.
      await stopRetiredWechatScene(c);
      const list = await c.listSessions();
      await c.synchronizeEventSnapshot(
        list.sessions.slice(0, 100).map((session) => session.id),
        (snapshot) => {
          for (const taskState of snapshot.taskStates) {
            handleEventRef.current({ method: "event.task_state", ...taskState });
          }
          if (supportsTaskApprovals(c)) {
            taskApprovalRevisionClock.advance();
            setTaskApprovalStates(restoreTaskApprovalStates(snapshot.taskApprovalStates));
          }
          for (const approval of snapshot.approvals) {
            if (approval.scope === "session") {
              handleEventRef.current({ method: "approval.request", ...approval });
            }
          }
          externalActiveTurnsRef.current = Object.fromEntries(
            snapshot.externalTurns.map((turn) => [turn.sessionId, turn.turnId]),
          );
          setExternalSessionActions(Object.fromEntries(
            snapshot.externalTurns.map((turn) => [turn.sessionId, "turn" as const]),
          ));
          setExternalSessionApprovals(Object.fromEntries(
            snapshot.approvals
              .filter((approval) => approval.scope === "external" && approval.parentSessionId === undefined)
              .map((approval) => [approval.sessionId, {
                approvalId: approval.approvalId,
                question: plain(approval.question),
                allowAlways: approval.allowAlways,
              }]),
          ));
          if (supportsExternalUserQuestions(c)) {
            setExternalQuestions((current) => restoreExternalQuestions(current, (snapshot.externalQuestions ?? [])
              .filter((request) => request.parentSessionId === undefined || supportsExternalDelegatedInteractions(c))
              .concat(supportsAgentDelegatedInteractions(c) ? (snapshot.agentQuestions ?? []).filter((request) => request.interactionKind === "agent") : [])));
          }
          if (supportsExternalDelegatedInteractions(c) || supportsAgentDelegatedInteractions(c)) {
            setDelegatedApprovals((current) => restoreDelegatedApprovals(current, [
              ...(supportsExternalDelegatedInteractions(c) ? snapshot.approvals
                .filter((approval) => approval.scope === "external" && approval.parentSessionId !== undefined) : []),
              ...(supportsAgentDelegatedInteractions(c) ? (snapshot.agentApprovals ?? []).filter((request) => request.interactionKind === "agent") : []),
            ]));
          }
        },
      );
      if (stale()) {
        c.close();
        return;
      }
      setServer({ pid: d.pid, version: info.version, provider: info.provider, model: info.model, cwd: info.cwd });
      sessionsRef.current = list.sessions;
      setSessions(list.sessions);
      // Plugin panels may contribute default-hidden module-dock entries. This is a local inventory read;
      // panel execution remains project-bound and requires a later authoritative Serve lookup.
      void c.listPlugins().then((result) => {
        if (!stale() && clientRef.current === c) {
          pluginsRef.current = result.plugins;
          setPlugins(result.plugins);
        }
      }).catch(() => {});
      const needsCredentials = info.setupState === "needs-credentials";
      setSetupRequired(needsCredentials);
      if (needsCredentials) {
        zoneRef.current = "settings";
        sessionOpenRequestRef.current += 1;
        setZoneRaw("settings");
        setSetSec("providers");
      }
      // Cold start uses the latest persisted navigation contract. A brand-new
      // profile still resolves to Chat, while a saved core module or Settings
      // destination remains respected.
      const manual = list.sessions.filter((s) => !isAutomated(s) && !isAssistantCwd(s.cwd));
      if (info.setupState !== "needs-credentials" && manual.length === 0 && openedProjects.length === 0) {
        const preferredPlace = initialAppPlace(
          localStorage.getItem("hara.zone"),
          parseNavigationPreferences(
            localStorage.getItem(NAVIGATION_PREFERENCES_KEY),
          ),
        );
        zoneRef.current = preferredPlace === "auto" ? "chat" : preferredPlace;
        sessionOpenRequestRef.current += 1;
        setZoneRaw(zoneRef.current);
      }
      void refreshModelInfo().catch(() => {});
      void refreshAgentCatalog({ cwd: info.cwd }).catch(() => {});
      void refreshOrganizationRoutes().catch(() => {});
      void refreshProviderRoutes().catch(() => {});
      void refreshSpaceDirectory()
        .then((directory) => {
          if (directory?.activeId !== "personal") return;
          void refreshAuto();
          void refreshArtifacts();
        })
        .catch(() => {});
      setPhase("ready");
    } catch (e: any) {
      c?.close();
      if (stale()) return;
      setErr(String(e?.message ?? e));
      setPhase("no-server");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearEngineBoundSurfaces, clearExtensionDock, clearStagedModelChanges, handleEvent, refreshAgentCatalog, refreshArtifacts, refreshAuto, refreshModelInfo, refreshOrganizationRoutes, refreshProviderRoutes, refreshSpaceDirectory]);

  useEffect(() => {
    if (phase !== "ready" || !active) return;
    void refreshModelInfo({ sessionId: active }).catch(() => {});
    void refreshAgentCatalog({ sessionId: active }).catch(() => {});
    const current = sessionsRef.current.find((session) => session.id === active);
    void refreshOrganizationRoutes(current?.cwd).catch(() => {});
    void refreshProviderRoutes(current?.cwd).catch(() => {});
    void refreshSpaceDirectory(current?.cwd).catch(() => {});
    return () => {
      modelInfoRequestRef.current += 1;
      agentCatalogRequestRef.current += 1;
      organizationRoutesRequestRef.current += 1;
      providerRoutesRequestRef.current += 1;
      spaceDirectoryRequestRef.current += 1;
    };
  }, [active, phase, refreshAgentCatalog, refreshModelInfo, refreshOrganizationRoutes, refreshProviderRoutes, refreshSpaceDirectory]);

  useEffect(() => {
    if (!active || !spaceDirectory) return;
    const session = sessionsRef.current.find((candidate) => candidate.id === active);
    if (session && sessionSpaceId(session, spaceDirectory) === spaceDirectory.activeId) return;
    // A Space change may finish before the next session is selected. Never leave another company's
    // transcript visible under the new Personal/company header during that transition.
    sessionOpenRequestRef.current += 1;
    activeRef.current = null;
    setActive(null);
  }, [active, spaceDirectory]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "1") (e.preventDefault(), apiRef.current.setZone("chat"));
      else if (e.key === "2") (e.preventDefault(), apiRef.current.setZone("projects"));
      else if (e.key === "3") (e.preventDefault(), apiRef.current.openAutomations());
      else if (e.key === "4") (e.preventDefault(), apiRef.current.setZone("groups"));
      else if (e.key === ",") (e.preventDefault(), apiRef.current.setZone("settings"));
      else if (e.key === "n") (e.preventDefault(), apiRef.current.openProject());
      else if (e.key === "f") {
        e.preventDefault();
        (document.getElementById("haraSearch") as HTMLInputElement | null)?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // pending empty-state card action fires once we're connected
  useEffect(() => {
    if (phase !== "ready" || setupRequired || !pendingRef.current) return;
    const act = pendingRef.current;
    pendingRef.current = null;
    if (act === "assistant") void apiRef.current.openAssistant();
    else void apiRef.current.openProject();
  }, [phase, setupRequired]);

  // project panels for the active project (cached per cwd; empty array caches the miss)
  const activeCwd = sessions.find((s) => s.id === active)?.cwd;
  useEffect(() => {
    const c = clientRef.current;
    if (!c || zone !== "projects" || !active || !activeCwd || projPanels[activeCwd] !== undefined) return;
    void c
      .projectPanels({ sessionId: active })
      .then((r) => setProjPanels((m) => ({ ...m, [activeCwd]: r?.panels ?? [] })))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zone, active, activeCwd]);

  useEffect(() => {
    void invoke<DesktopUpdateStorageStatus>("inspect_desktop_update_storage")
      .then(setUpdateStorage)
      .catch(() => {});
    void invoke<CommandLineHaraStatus>("synchronize_command_line_hara")
      .then(setCommandLineHara)
      .catch((error: any) => {
        setCommandLineTone("error");
        setCommandLineNotice(String(error?.message ?? error).slice(0, 220));
        void invoke<CommandLineHaraStatus>("inspect_command_line_hara")
          .then(setCommandLineHara)
          .catch(() => {});
      });
  }, []);

  const activeTimeline = active ? transcripts[active] : undefined;
  const activeTimelineTask = active ? taskStates[active] : undefined;
  const activeModelConnectionFailure = (active ? modelConnectionFailures[active] : undefined) ?? [
      activeTimelineTask?.detail,
      activeTimelineTask?.checkpoint.blockReason,
      activeTimelineTask?.checkpoint.completion?.dependency?.detail,
      ...(activeTimelineTask?.checkpoint.completion?.dependency?.evidence ?? []),
    ].map(modelConnectionFailureKind).find((kind) => kind !== undefined);
  const activeTimelineBusy = active ? !!busy[active] : false;
  const scrollTimelineToLatest = useCallback(() => {
    timelineFollowRef.current = true;
    setTimelineHasNewContent(false);
    if (timelineScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(timelineScrollFrameRef.current);
    }
    timelineScrollFrameRef.current = window.requestAnimationFrame(() => {
      timelineScrollFrameRef.current = null;
      const scroller = bottomRef.current?.parentElement;
      if (!scroller) return;
      scroller.scrollTop = scroller.scrollHeight;
    });
  }, []);
  useEffect(() => {
    const scroller = bottomRef.current?.parentElement;
    if (!scroller) return;
    const updateFollowState = () => {
      const remaining = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      const followsLatest = remaining <= 96;
      timelineFollowRef.current = followsLatest;
      if (followsLatest) setTimelineHasNewContent(false);
    };
    updateFollowState();
    scroller.addEventListener("scroll", updateFollowState, { passive: true });
    return () => scroller.removeEventListener("scroll", updateFollowState);
  }, [active]);
  useEffect(() => {
    const itemCount = activeTimeline?.length ?? 0;
    const sessionChanged = timelineLastSessionRef.current !== active;
    const ownMessageAdded = !sessionChanged
      && itemCount > timelineLastItemCountRef.current
      && activeTimeline?.[itemCount - 1]?.kind === "user";
    if (sessionChanged || ownMessageAdded) timelineFollowRef.current = true;
    if (timelineFollowRef.current) {
      scrollTimelineToLatest();
    } else if (itemCount > timelineLastItemCountRef.current) {
      setTimelineHasNewContent(true);
    }
    timelineLastSessionRef.current = active;
    timelineLastItemCountRef.current = itemCount;
  }, [active, activeTimeline, activeTimelineBusy, activeTimelineTask, scrollTimelineToLatest]);
  useEffect(() => () => {
    if (timelineScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(timelineScrollFrameRef.current);
    }
  }, []);

  // ambient automation counter: automated sessions updated since last seen marker
  useEffect(() => {
    if (!auto || auto === "old-server") {
      setAutoUnread(0);
      return;
    }
    const seen = localStorage.getItem("hara.autoSeen") ?? "";
    if (settingsOpen && setSec === "automations" && autoView === "runs") {
      localStorage.setItem("hara.autoSeen", new Date().toISOString());
      setAutoUnread(0);
      return;
    }
    setAutoUnread(auto.sessions.filter((s) => s.updatedAt > seen).length);
  }, [auto, autoView, setSec, settingsOpen]);
  const markAutoSeen = () => {
    localStorage.setItem("hara.autoSeen", new Date().toISOString());
    setAutoUnread(0);
  };

  const startServer = async () => {
    setErr("");
    try {
      const pid = await invoke<number>("start_serve");
      setPhase("connecting");
      let up = false;
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const raw = await invoke<string | null>("read_discovery");
        if (raw) {
          try {
            const discovery: Discovery = JSON.parse(raw);
            if (discovery.pid === pid) {
              up = true;
              break;
            }
          } catch {
            // Serve writes discovery atomically, but tolerate a malformed/stale local file while
            // the new child is still starting and keep polling for its authenticated endpoint.
          }
        }
      }
      if (!up) {
        const log = await invoke<string>("read_serve_log").catch(() => "");
        // Old serves exited before exposing the secure provider-settings RPC. Do not fall back to a
        // second config writer in Rust; the user explicitly gets an upgrade path instead.
        if (/not authenticated/i.test(log)) {
          setErr("This Hara Desktop includes an engine that is too old for model settings. Update Hara Desktop and restart it.");
          setPhase("no-server");
          return;
        }
        setErr(log ? `hara serve did not come up. Log tail:\n${log}` : "hara serve did not come up (no log)");
        setPhase("no-server");
        return;
      }
      await connect(pid);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
      setPhase("no-server");
    }
  };

  useEffect(() => {
    // React StrictMode runs effects twice in development. Consume the native one-shot marker and
    // choose the launch path once per renderer lifetime: ordinary launches only discover; an
    // updater relaunch starts the newly bundled sidecar before reconnecting.
    if (bootstrapStartedRef.current) return;
    bootstrapStartedRef.current = true;
    void invoke<boolean>("take_update_restart_marker")
      .then((updateRestart) => (updateRestart ? startServer() : connect()))
      .catch(() => connect());
    // `startServer` intentionally participates only in this one-shot bootstrap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connect]);

  useEffect(
    () => () => {
      connectGenerationRef.current += 1;
      const client = clientRef.current;
      clientRef.current = null;
      client?.close();
    },
    [],
  );

  const refreshSessions = async () => {
    const c = clientRef.current;
    if (!c) return;
    const list = await c.listSessions();
    // Keep imperative routing in sync before React commits the state update. Fork → refresh → setZone
    // happens in one async continuation and must be able to select the newly returned session.
    sessionsRef.current = list.sessions;
    setSessions(list.sessions);
  };
  refreshSessionsRef.current = refreshSessions;

  const saveAgentProfile = async (
    profile: Parameters<HaraClient["updateAgentProfile"]>[0]["profile"],
    execution?: Parameters<HaraClient["updateAgentProfile"]>[0]["execution"],
  ): Promise<void> => {
    const client = clientRef.current;
    const agent = agentCatalog?.agents.find((candidate) => candidate.ref === profileAgentRef);
    if (!client || !agent?.revision || profileAgentSaving) return;
    setProfileAgentSaving(true);
    setProfileAgentError("");
    try {
      const result = await client.updateAgentProfile({
        ref: agent.ref,
        expectedRevision: agent.revision,
        profile,
        ...(execution ? { execution } : {}),
        ...(active ? { sessionId: active } : { cwd: agent.home || server?.cwd }),
      });
      setAgentCatalog(result.catalog);
      setProfileAgentRef(null);
    } catch (error: any) {
      setProfileAgentError(String(error?.message ?? error).slice(0, 240));
      if (error?.code === -32005) {
        void refreshAgentCatalog(active ? { sessionId: active } : { cwd: agent.home || server?.cwd }).catch(() => {});
      }
    } finally {
      setProfileAgentSaving(false);
    }
  };

  const saveAgentRuntime = async (runtimeId: Parameters<HaraClient["setAgentRuntime"]>[0]["runtimeId"]): Promise<void> => {
    const client = clientRef.current;
    const agent = agentCatalog?.agents.find((candidate) => candidate.ref === profileAgentRef);
    if (!client?.supports("agents.set-runtime") || !agent || profileAgentSaving || runtimeSaveInFlightRef.current) return;
    const input = agentRuntimeSelection(agent, runtimeId, agentCatalog?.runtimeOptions ?? []);
    if (!input) return;
    runtimeSaveInFlightRef.current = true;
    const requestId = ++agentCatalogRequestRef.current;
    const isCurrent = () => clientRef.current === client && profileAgentRefLive.current === agent.ref
      && agentCatalogRequestRef.current === requestId;
    setProfileAgentSaving(true);
    setProfileAgentError("");
    try {
      const result = await client.setAgentRuntime({ ...input,
        ...(active ? { sessionId: active } : { cwd: agent.home || server?.cwd }),
      });
      if (isCurrent()) setAgentCatalog(result.catalog);
    } catch (error: any) {
      if (isCurrent()) {
        setProfileAgentError(String(error?.message ?? error).slice(0, 240));
        if (error?.code === -32005) void refreshAgentCatalog(active ? { sessionId: active } : { cwd: agent.home || server?.cwd }).catch(() => {});
      }
    } finally {
      runtimeSaveInFlightRef.current = false;
      setProfileAgentSaving(false);
    }
  };

  const hireAgent = async (input: HireAgentInput): Promise<void> => {
    const client = clientRef.current;
    if (!client || hireAgentSaving) return;
    if (input.runtimeId && !agentCatalog?.runtimeOptions?.some((option) => option.id === input.runtimeId && option.available)) {
      setHireAgentError(locale === "zh" ? "所选引擎已不可用，请重新选择；不会自动切换。" : "The selected Runtime is no longer available. Choose explicitly; no fallback will run.");
      return;
    }
    if (!client.supports("agents.create")) {
      setHireAgentError(locale === "zh" ? "当前 Hara 引擎版本还不支持雇佣 Agent。" : "This Hara engine does not support hiring Agents yet.");
      return;
    }
    if (input.blueprint && !client.supportsFeature(AGENT_BLUEPRINT_FEATURE)) {
      setHireAgentError(locale === "zh"
        ? "当前 Hara 引擎版本无法验证岗位来源，请升级引擎后再从人才市场雇佣。"
        : "This Hara engine cannot verify blueprint provenance. Upgrade it before hiring from the Talent Market.");
      return;
    }
    setHireAgentSaving(true);
    setHireAgentError("");
    try {
      const cwd = activeRef.current
        ? sessionsRef.current.find((session) => session.id === activeRef.current)?.cwd
        : server?.cwd;
      const result = await client.createAgent({ ...input, ...(cwd ? { cwd } : {}) });
      setAgentCatalog(result.catalog);
      setHireAgentOpen(false);
      setTalentMarketOpen(false);
      setHireAgentBlueprint(null);
      const agent = result.agent;
      if (agent) {
        setWorkbenchInboxMode("agents");
        setWorkbenchInboxTarget({ kind: "agent", id: agent.ref });
      }
    } catch (error: any) {
      setHireAgentError(String(error?.message ?? error).slice(0, 240));
    } finally {
      setHireAgentSaving(false);
    }
  };

  const archiveProfileAgent = async (): Promise<void> => {
    const client = clientRef.current;
    const agent = agentCatalog?.agents.find((candidate) => candidate.ref === profileAgentRef);
    if (!client || !agent?.revision || profileAgentSaving || !agent.allowedActions?.includes("archive")) return;
    const confirmed = window.confirm(locale === "zh"
      ? `解除雇佣“${agentDisplayName(agent)}”吗？\n\nAgent 会从 Hara 团队目录隐藏；外部角色文件不会被修改，历史对话也不会删除，以后可从人才市场重新雇佣。`
      : `Dismiss “${agentDisplayName(agent)}”?\n\nThe Agent will leave Hara's active directory. External role files and conversation history stay untouched, and you can re-hire it later.`);
    if (!confirmed) return;
    setProfileAgentSaving(true);
    setProfileAgentError("");
    try {
      const activeSession = active
        ? sessionsRef.current.find((session) => session.id === active)
        : undefined;
      const result = await client.archiveAgent({
        ref: agent.ref,
        expectedRevision: agent.revision,
        ...(activeSession?.agentRef === agent.ref
          ? { sessionId: activeSession.id }
          : { cwd: agent.home || activeSession?.cwd || server?.cwd }),
      });
      setAgentCatalog(result.catalog);
      setProfileAgentRef(null);
      if (workbenchInboxTarget?.kind === "agent" && workbenchInboxTarget.id === agent.ref) {
        setWorkbenchInboxTarget(null);
      }
    } catch (error: any) {
      setProfileAgentError(String(error?.message ?? error).slice(0, 240));
    } finally {
      setProfileAgentSaving(false);
    }
  };

  const newSession = async (cwd?: string, agentRef?: string): Promise<string | null> => {
    const c = clientRef.current;
    if (!c || sessionCreatingRef.current) return null;
    const directory = spaceDirectoryRef.current;
    const activeSpace = directory?.spaces.find((space) => space.id === directory.activeId);
    if (
      activeSpace?.kind === "organization"
      && companySpaceNeedsReenrollment(activeSpace.accessState)
    ) {
      setErr(unavailableCompanySpaceMessage(locale));
      return null;
    }
    if (!discardCurrentExtensionDraft()) return null;
    artifactOpenRequestRef.current += 1;
    setArtifactBusy("");
    setActiveArtifact(null);
    setActivePresentation(null);
    setPresentationPreviewHtml(null);
    setArtifactRevisions([]);
    setArtifactValidationReport(null);
    setArtifactExportReceipt(null);
    const sessionHint = {
      cwd: cwd ?? server?.cwd ?? "",
      source: "interactive",
      ...(agentRef && agentRef !== "main" ? { agentRef } : {}),
    };
    const requestId = ++sessionOpenRequestRef.current;
    sessionCreatingRef.current = true;
    setSessionCreating(true);
    let r: Awaited<ReturnType<HaraClient["createSession"]>>;
    try {
      r = await c.createSession({
        ...(cwd ? { cwd } : {}),
        ...(defaultApproval ? { approval: defaultApproval } : {}),
        ...(agentRef && agentRef !== "main" ? { agentRef } : {}),
      });
    } catch (error: any) {
      const recovery = companyAccessRecoveryMessage(error, locale);
      setErr(recovery || (locale === "zh"
        ? `无法新建会话：${String(error?.message ?? error).slice(0, 180)}`
        : `Could not create the conversation: ${String(error?.message ?? error).slice(0, 180)}`));
      if (recovery) {
        void Promise.all([
          refreshSpaceDirectory(sessionHint.cwd),
          refreshOrganizationRoutes(sessionHint.cwd),
        ]).catch(() => undefined);
      }
      return null;
    } finally {
      sessionCreatingRef.current = false;
      setSessionCreating(false);
    }
    attachedSessionsRef.current.add(r.sessionId);
    setTranscripts((tr) => ({ ...tr, [r.sessionId]: [] }));
    let refreshError: unknown;
    try {
      await refreshSessions();
    } catch (error) {
      refreshError = error;
    }
    let created = sessionsRef.current.find((session) => session.id === r.sessionId);
    if (!created) {
      created = createdSessionListItem(r, sessionHint);
      const visible = keepCreatedSessionVisible(sessionsRef.current, created);
      sessionsRef.current = visible;
      setSessions(visible);
    }
    rememberSession(r.sessionId, created);
    if (
      sessionActivationAllowed(requestId, sessionOpenRequestRef.current, zoneRef.current, created)
    ) {
      activateSession(r.sessionId, created);
    }
    if (refreshError) {
      setErr(locale === "zh"
        ? `会话已创建并恢复显示，但列表刷新失败：${String((refreshError as any)?.message ?? refreshError).slice(0, 160)}`
        : `The conversation was created and restored locally, but the list refresh failed: ${String((refreshError as any)?.message ?? refreshError).slice(0, 160)}`);
    }
    return r.sessionId;
  };

  const startOrganizationSession = async (
    connection: OrganizationConnection,
    model: string,
  ): Promise<void> => {
    const client = clientRef.current;
    const sourceSessionId = active;
    const sourceSession = sourceSessionId
      ? sessionsRef.current.find((candidate) => candidate.id === sourceSessionId)
      : undefined;
    if (!client || !sourceSessionId || !sourceSession || modelConnectionTransferRef.current) return;
    const sourceSpaceId = sessionSpaceId(sourceSession, spaceDirectoryRef.current);
    const targetSpaceId = organizationConnectionSpaceId(connection);
    if (sourceSpaceId !== targetSpaceId) {
      setErr(locale === "zh"
        ? "公司会话不能复制到其他空间。请先切换到目标公司，再新建一段空白对话。"
        : "Company conversations cannot be copied across Spaces. Switch to the target company, then start a blank conversation.");
      return;
    }
    if (!client.supportsFeature(CROSS_PROFILE_FORK_FEATURE)) {
      setErr(locale === "zh"
        ? "当前 Hara 引擎不支持携带上下文切换连接，请先更新 Hara Desktop。"
        : "Update Hara Desktop before continuing a conversation on another connection.");
      return;
    }
    if (busyRef.current[sourceSessionId]) {
      push(sourceSessionId, (items) => [...items, {
        kind: "notice",
        text: locale === "zh"
          ? "当前任务仍在运行；请等待结束后再从其他连接新建对话。"
          : "The current task is still running. Wait for it to finish before starting on another connection.",
      }]);
      return;
    }
    const allowedModels = connection.availableModels?.length
      ? connection.availableModels
      : connection.model ? [connection.model] : [];
    if (!allowedModels.includes(model)) {
      setErr(locale === "zh"
        ? `企业连接“${connection.label}”没有授权模型 ${model}。请刷新连接后重试。`
        : `Organization connection “${connection.label}” does not authorize ${model}. Refresh the connection and try again.`);
      return;
    }
    const sourceDraft = composerDrafts[sourceSessionId] ?? emptyComposerDraft();
    const hasDraft = !!sourceDraft.text.trim() || sourceDraft.attachments.length > 0;
    const confirmed = window.confirm(locale === "zh"
      ? [
          `要使用“${connection.label} · ${model}”复制当前对话并继续吗？`,
          "当前对话内容、任务状态和附件引用会复制到新对话。",
          "只有你下一次发送时才会作为上下文交给该企业连接。",
          "原对话仍留在原连接且不会被修改。",
          "复制成功后，此连接也将作为新对话的默认连接。",
          hasDraft
            ? "当前未发送的文字和附件也会移动到新对话，但不会自动发送。"
            : "新对话会绑定该企业连接，但不会自动发送任何内容。",
        ].join("\n\n")
      : [
          `Copy this conversation and continue with “${connection.label} · ${model}”?`,
          "Conversation content, task state, and attachment references will be copied into a new conversation.",
          "The copied context reaches that organization connection only after your next Send.",
          "The original conversation stays on its original connection and is not changed.",
          "After a successful copy, this connection also becomes the default for new conversations.",
          hasDraft
            ? "Your unsent text and attachments also move to the new draft, but are not sent automatically."
            : "The new conversation is pinned to that organization connection and sends nothing automatically.",
        ].join("\n\n"));
    if (!confirmed) return;
    if (!discardCurrentExtensionDraft()) return;

    modelConnectionTransferRef.current = true;
    setModelConnectionTransferPending(true);
    setModelPickerOpen(false);
    setModelSearch("");
    setErr("");
    let copiedSessionId: string | undefined;
    let defaultUpdateUnconfirmed = false;
    try {
      const forked = await client.forkSession(sourceSessionId, {
        targetProfileId: connection.id,
        targetModel: model,
        targetSpaceId,
        transferHistory: true,
      });
      const nextSessionId = forked.sessionId;
      copiedSessionId = nextSessionId;
      // The host validates the complete durable history before any default-route mutation.
      try {
        const nextRoutes = await client.useOrganizationConnection(connection.id, sourceSession.cwd);
        setOrganizationRoutes(nextRoutes);
        const route = await client.listProviderSettings(sourceSession.cwd);
        if (route) {
          setProviderRoutes(route);
          setSetupRequired(!route.current.authenticated);
          setServer((current) => current
            ? { ...current, provider: route.current.provider, model: route.current.model }
            : current);
        }
      } catch {
        // A lost default-update ACK must not hide a successfully created, pinned conversation.
        defaultUpdateUnconfirmed = true;
      }
      attachedSessionsRef.current.add(nextSessionId);
      setSessionReadOnly(nextSessionId, null);
      setTranscripts((current) => {
        const next = {
          ...current,
          [nextSessionId]: conversationItemsFromHistory(forked.history),
        };
        transcriptsRef.current = next;
        return next;
      });
      rememberSession(nextSessionId, { cwd: sourceSession.cwd, source: "interactive" });
      setComposerDrafts((current) => {
        const draftToMove = current[sourceSessionId] ?? sourceDraft;
        const next = { ...current, [nextSessionId]: draftToMove };
        delete next[sourceSessionId];
        return next;
      });
      setActive(nextSessionId);
      await refreshSessions();
      await refreshModelInfo({ sessionId: nextSessionId });
      void refreshOrganizationRoutes(sourceSession.cwd).catch(() => {});
      void refreshProviderRoutes(sourceSession.cwd).catch(() => {});
      void refreshGroupsDirectory();
      if (defaultUpdateUnconfirmed) setErr(locale === "zh"
        ? "对话复制已完成并绑定所选连接，但默认连接更新未获确认。请在设置中重新读取默认连接；不要重复复制，内容未自动发送。"
        : "The conversation was copied and pinned to the selected connection, but the default update was not confirmed. Read the default again in Settings; do not copy again. Nothing was sent automatically.");
    } catch (error) {
      const recovery = companyAccessRecoveryMessage(error, locale);
      if (recovery) {
        quarantineCompanySession(sourceSessionId, recovery, connection.id);
        setSetupRequired(true);
      }
      const detail = String(error instanceof Error ? error.message : error);
      setErr(copiedSessionId
        ? (locale === "zh"
          ? `对话复制已完成，但后续刷新未完成。请刷新并打开已复制的对话，不要重复复制；内容未自动发送。${defaultUpdateUnconfirmed ? "默认连接更新也未获确认，请在设置中核对。" : ""}`
          : `The conversation was copied, but a follow-up refresh did not finish. Refresh and open the copied conversation; do not copy again. Nothing was sent automatically.${defaultUpdateUnconfirmed ? " The default update was also unconfirmed; check Settings." : ""}`)
        : recovery ?? (locale === "zh"
          ? `未能确认复制当前对话到企业连接：${detail}。请先刷新列表核对；默认连接未改变，内容未自动发送。`
          : `Could not confirm the copy to the organization connection: ${detail}. Check the refreshed list first; the default connection is unchanged and nothing was sent automatically.`));
    } finally {
      modelConnectionTransferRef.current = false;
      setModelConnectionTransferPending(false);
    }
  };

  const startPersonalConnectionSession = async (connection: ProviderConnection): Promise<void> => {
    const client = clientRef.current;
    const sourceSessionId = active;
    const sourceSession = sourceSessionId
      ? sessionsRef.current.find((candidate) => candidate.id === sourceSessionId)
      : undefined;
    if (!client || !sourceSessionId || !sourceSession || modelConnectionTransferRef.current) return;
    const sourceSpaceId = sessionSpaceId(sourceSession, spaceDirectoryRef.current);
    const sourceIsCompany = sourceSpaceId !== "personal";
    const sourceSpace = spaceDirectoryRef.current?.spaces.find((space) => space.id === sourceSpaceId);
    if (sourceIsCompany && sourceSpace?.personalModelConnections !== "allowed") {
      setErr(locale === "zh"
        ? "该公司尚未允许在公司空间中使用成员个人 Key。请选择公司托管模型，或请管理员开启此策略。"
        : "This company has not allowed member-owned API keys inside its Space. Choose a managed model or ask an administrator to enable the policy.");
      return;
    }
    if (!client.supportsFeature(CROSS_PROFILE_FORK_FEATURE)) {
      setErr(locale === "zh"
        ? "当前 Hara 引擎不支持携带上下文切换连接，请先更新 Hara Desktop。"
        : "Update Hara Desktop before continuing a conversation on another connection.");
      return;
    }
    if (sourceIsCompany && !client.supportsFeature(SPACE_ROUTE_FEATURE)) {
      setErr(locale === "zh"
        ? "当前 Hara 引擎尚不能把公司空间与个人模型连接安全分开，请先更新 Hara Desktop。"
        : "Update Hara Desktop before using a personal model connection inside a company Space.");
      return;
    }
    if (busyRef.current[sourceSessionId]) {
      push(sourceSessionId, (items) => [...items, {
        kind: "notice",
        text: locale === "zh"
          ? "当前任务仍在运行；请等待结束后再从其他连接新建对话。"
          : "The current task is still running. Wait for it to finish before starting on another connection.",
      }]);
      return;
    }
    if ((!sourceIsCompany && providerRoutes?.switchLocked) || providerRoutes?.current.environmentOverride) {
      setErr(locale === "zh"
        ? "当前项目或启动配置固定了模型连接；请先在“模型与连接”中解除固定。"
        : "This project or launch configuration pins the model connection. Remove the pin in Models & connections first.");
      return;
    }
    if (!connection.authenticated) {
      setErr(locale === "zh"
        ? `个人连接“${connection.label}”尚未通过认证，请先到“模型与连接”检查。`
        : `Personal connection “${connection.label}” is not authenticated. Check it in Models & connections first.`);
      return;
    }
    if (!connectionCanCopyNativeImages(
      conversationHasNativeImages(transcriptsRef.current[sourceSessionId] ?? []),
      connection.capabilities?.imageInput,
    )) {
      setErr(locale === "zh"
        ? "当前历史含原生图片。请先在“模型与连接”为目标个人连接选择已确认支持图片的模型，再复制并继续；原对话和默认连接未改变。"
        : "History contains native images. Choose a model with confirmed image support for the target personal connection in Models & connections before copying; the original conversation and default connection are unchanged.");
      return;
    }
    const sourceDraft = composerDrafts[sourceSessionId] ?? emptyComposerDraft();
    const hasDraft = !!sourceDraft.text.trim() || sourceDraft.attachments.length > 0;
    const confirmed = window.confirm(locale === "zh"
      ? sourceIsCompany
        ? [
            `要在“${sourceSpace?.name ?? "当前公司"}”空间中改用个人连接“${connection.label} · ${connection.model}”吗？`,
            "新对话仍属于公司：项目数据、Agent、历史记录和权限不会转入个人空间。",
            "你下一次发送时，公司对话上下文和附件会交给该个人模型服务商处理，并计入你的个人 Key 账单。",
            "公司的模型限制、工具限制和审批规则仍会逐轮执行；原对话不会被修改。",
            hasDraft
              ? "当前未发送的文字和附件会移动到新对话，但不会自动发送。"
              : "新对话只会绑定这条个人连接，不会自动发送任何内容。",
          ].join("\n\n")
        : [
            `要使用“${connection.label} · ${connection.model}”复制当前对话并继续吗？`,
            "当前对话内容、任务状态和附件引用会复制到新的个人对话。",
            "只有你下一次发送时才会作为上下文交给这条个人连接。",
            "原对话仍留在原连接且不会被修改。",
            "复制成功后，此连接也将作为新对话的默认连接。",
            hasDraft
              ? "当前未发送的文字和附件也会移动到新对话，但不会自动发送。"
              : "新对话会绑定这条个人连接，但不会自动发送任何内容。",
          ].join("\n\n")
      : sourceIsCompany
        ? [
            `Use personal connection “${connection.label} · ${connection.model}” inside “${sourceSpace?.name ?? "this company"}”?`,
            "The new conversation remains company-owned: project data, Agents, history, and permissions do not move to Personal.",
            "On your next Send, company context and attachments go to this personal model provider and are billed to your personal key.",
            "Company model, tool, and approval rules remain enforced on every turn; the original conversation is unchanged.",
            hasDraft
              ? "Your unsent text and attachments move to the new draft, but are not sent automatically."
              : "The new conversation only binds this personal connection and sends nothing automatically.",
          ].join("\n\n")
        : [
            `Copy this conversation and continue with “${connection.label} · ${connection.model}”?`,
            "Conversation content, task state, and attachment references will be copied into a new personal conversation.",
            "The copied context reaches that personal connection only after your next Send.",
            "The original conversation stays on its original connection and is not changed.",
            "After a successful copy, this connection also becomes the default for new conversations.",
            hasDraft
              ? "Your unsent text and attachments also move to the new draft, but are not sent automatically."
              : "The new conversation is pinned to that personal connection and sends nothing automatically.",
          ].join("\n\n"));
    if (!confirmed) return;
    if (!discardCurrentExtensionDraft()) return;

    modelConnectionTransferRef.current = true;
    setModelConnectionTransferPending(true);
    setModelPickerOpen(false);
    setModelSearch("");
    setErr("");
    let copiedSessionId: string | undefined;
    let defaultUpdateUnconfirmed = false;
    try {
      const forked = await client.forkSession(sourceSessionId, {
        targetProfileId: connection.id,
        targetModel: connection.model,
        targetSpaceId: sourceSpaceId,
        transferHistory: true,
      });
      const nextSessionId = forked.sessionId;
      copiedSessionId = nextSessionId;
      if (!sourceIsCompany) {
        try {
          const nextRoute = await client.useProviderConnection(connection.id, sourceSession.cwd);
          setProviderRoutes(nextRoute);
          setSetupRequired(!nextRoute.current.authenticated);
          setServer((current) => current
            ? { ...current, provider: nextRoute.current.provider, model: nextRoute.current.model }
            : current);
          setOrganizationRoutes((current) => current
            ? {
                ...current,
                activeId: connection.id,
                connections: current.connections.map((candidate) => ({ ...candidate, active: false })),
              }
            : current);
        } catch {
          defaultUpdateUnconfirmed = true;
        }
      }
      attachedSessionsRef.current.add(nextSessionId);
      setSessionReadOnly(nextSessionId, null);
      setTranscripts((current) => {
        const next = {
          ...current,
          [nextSessionId]: conversationItemsFromHistory(forked.history),
        };
        transcriptsRef.current = next;
        return next;
      });
      rememberSession(nextSessionId, { cwd: sourceSession.cwd, source: "interactive" });
      setComposerDrafts((current) => {
        const draftToMove = current[sourceSessionId] ?? sourceDraft;
        const next = { ...current, [nextSessionId]: draftToMove };
        delete next[sourceSessionId];
        return next;
      });
      setActive(nextSessionId);
      await refreshSessions();
      await refreshModelInfo({ sessionId: nextSessionId });
      void refreshProviderRoutes(sourceSession.cwd).catch(() => {});
      void refreshOrganizationRoutes(sourceSession.cwd).catch(() => {});
      void refreshGroupsDirectory();
      if (defaultUpdateUnconfirmed) setErr(locale === "zh"
        ? "对话复制已完成并绑定所选连接，但默认连接更新未获确认。请在设置中重新读取默认连接；不要重复复制，内容未自动发送。"
        : "The conversation was copied and pinned to the selected connection, but the default update was not confirmed. Read the default again in Settings; do not copy again. Nothing was sent automatically.");
    } catch (error) {
      const detail = String(error instanceof Error ? error.message : error);
      setErr(copiedSessionId
        ? (locale === "zh"
          ? `对话复制已完成，但后续刷新未完成。请刷新并打开已复制的对话，不要重复复制；内容未自动发送。${defaultUpdateUnconfirmed ? "默认连接更新也未获确认，请在设置中核对。" : ""}`
          : `The conversation was copied, but a follow-up refresh did not finish. Refresh and open the copied conversation; do not copy again. Nothing was sent automatically.${defaultUpdateUnconfirmed ? " The default update was also unconfirmed; check Settings." : ""}`)
        : (locale === "zh"
          ? `未能确认复制当前对话到个人连接：${detail}。请先刷新列表核对；默认连接未改变，内容未自动发送。`
          : `Could not confirm the copy to the personal connection: ${detail}. Check the refreshed list first; the default connection is unchanged and nothing was sent automatically.`));
    } finally {
      modelConnectionTransferRef.current = false;
      setModelConnectionTransferPending(false);
    }
  };

  const openSession = async (id: string) => {
    const c = clientRef.current;
    if (!c) return;
    const session = sessionsRef.current.find((candidate) => candidate.id === id);
    if (session && workbenchInboxMode === "external") {
      setWorkbenchInboxMode("agents");
      setWorkbenchInboxTarget(null);
    }
    const directory = spaceDirectoryRef.current;
    const activeSpaceId = directory?.activeId ?? "personal";
    const wrongSpace = (binding: { profileId?: string; spaceId?: string }): boolean =>
      sessionSpaceId(binding, directory) !== activeSpaceId;
    const reportWrongSpace = (binding: { profileId?: string; spaceId?: string }): void => {
      setErr(t(sessionSpaceErrorKey(binding, directory)));
    };
    if (session && wrongSpace(session)) {
      reportWrongSpace(session);
      return;
    }
    if (!session && !c.supports("session.history") && !c.supportsFeature(READONLY_HISTORY_FEATURE)) {
      setErr(locale === "zh"
        ? "这条对话不在当前会话目录中；请刷新列表后再打开。"
        : "This conversation is not in the current session directory. Refresh the list before opening it.");
      return;
    }
    if (id !== activeRef.current && !discardCurrentExtensionDraft()) return;
    artifactOpenRequestRef.current += 1;
    setArtifactBusy("");
    setActiveArtifact(null);
    setActivePresentation(null);
    setPresentationPreviewHtml(null);
    setArtifactRevisions([]);
    setArtifactValidationReport(null);
    setArtifactExportReceipt(null);
    const requestId = ++sessionOpenRequestRef.current;
    let preflightReplay: Awaited<ReturnType<HaraClient["readSession"]>> | undefined;
    let expected: SessionPlaceInput = session ?? {
      cwd: zoneRef.current === "chat" && home ? `${home}/.hara/workspace` : server?.cwd ?? "",
      source: "interactive",
    };
    if (!session) {
      try {
        preflightReplay = await c.readSession(id);
      } catch (error: any) {
        setErr(String(error?.message ?? error));
        return;
      }
      // An out-of-directory id is untrusted input (for example a stale notification). Authorize its
      // persisted audience before attaching a provider or hydrating any transcript into this Space.
      if ((!preflightReplay.spaceId && !preflightReplay.profileId) || wrongSpace(preflightReplay)) {
        reportWrongSpace(preflightReplay);
        return;
      }
      expected = { cwd: preflightReplay.cwd, source: "interactive" };
    }
    const mayActivate = () =>
      sessionActivationAllowed(requestId, sessionOpenRequestRef.current, zoneRef.current, expected);
    setUnread((u) => ({ ...u, [id]: false }));
    if (transcriptsRef.current[id] && attachedSessionsRef.current.has(id)) {
      if (mayActivate()) activateSession(id, expected);
      return;
    }
    try {
      const submittedRevision = taskApprovalRevisionClock.capture(id);
      const r = await c.resumeSession(id, defaultApproval || undefined);
      if (wrongSpace(r)) {
        reportWrongSpace(r);
        return;
      }
      attachedSessionsRef.current.add(id);
      rememberSessionApproval(id, r.approval);
      if (supportsTaskApprovals(c)) {
        setTaskApprovalStates((current) => projectTaskApprovalReceipt(current, id, r.taskApprovalState,
          submittedRevision, taskApprovalRevisionClock.current(id)));
      }
      setSessionReadOnly(id, null);
      setErr("");
      hydrateLegacyTaskState(c, id, r.task);
      setTranscripts((tr) => {
        const next = {
          ...tr,
          [id]: restoreSessionApprovals(
            conversationItemsFromHistory(r.history),
            id,
            taskStatesRef.current[id],
            r.pendingApprovals,
            { sessionId: id, items: tr[id] ?? [] },
          ),
        };
        transcriptsRef.current = next;
        return next;
      });
      if (mayActivate()) {
        activateSession(id, expected);
      }
    } catch (resumeError: any) {
      const reason = String(resumeError?.message ?? resumeError);
      if (
        !c.supports("session.history")
        && !c.supportsFeature(READONLY_HISTORY_FEATURE)
      ) {
        setErr(reason);
        return;
      }
      try {
        const replay = preflightReplay ?? await c.readSession(id);
        if ((!session && !replay.spaceId && !replay.profileId) || wrongSpace(replay)) {
          reportWrongSpace(replay);
          return;
        }
        attachedSessionsRef.current.delete(id);
        setSessionReadOnly(id, { reason });
        setErr("");
        setTranscripts((tr) => {
          const next = { ...tr, [id]: conversationItemsFromHistory(replay.history) };
          transcriptsRef.current = next;
          return next;
        });
        if (mayActivate()) {
          activateSession(id, expected);
        }
      } catch (historyError: any) {
        setErr(`${reason}\n${String(historyError?.message ?? historyError)}`);
      }
    }
  };

  const switchSpace = async (
    spaceId: string,
    options: { force?: boolean; activeDirectory?: SpaceDirectory } = {},
  ): Promise<boolean> => {
    const client = clientRef.current;
    const current = spaceDirectoryRef.current;
    if (!client || spaceSwitchInFlightRef.current) return false;
    if (current?.activeId === spaceId && !options.force) return true;
    if (!discardCurrentExtensionDraft()) return false;
    spaceSwitchInFlightRef.current = true;
    const requestId = ++spaceSwitchRequestRef.current;
    const stale = () => (
      clientRef.current !== client
      || spaceSwitchRequestRef.current !== requestId
    );
    const currentSession = activeRef.current
      ? sessionsRef.current.find((session) => session.id === activeRef.current)
      : undefined;
    if (currentSession) rememberSession(currentSession.id, currentSession);
    const cwd = currentSession?.cwd ?? server?.cwd;
    const loadSnapshot = async (directory: SpaceDirectory, expectedSpaceId: string) => {
      const [listed, providers, organizations, catalog, models] = await Promise.all([
        client.listSessions(),
        client.listProviderSettings(cwd),
        client.listOrganizationConnections(cwd),
        client.listAgents({ cwd }),
        client.listModels({ cwd }),
      ]);
      if (directory.activeId !== expectedSpaceId) {
        throw new Error("the engine returned a different active Space");
      }
      if (!catalog) {
        throw new Error("the engine did not return an Agent catalog for the active Space");
      }
      if (catalog.agents.some((agent) => agent.spaceId !== directory.activeId)) {
        throw new Error("the Agent catalog does not match the active Space");
      }
      return { listed, providers, organizations, catalog, models };
    };
    const commitSnapshot = (
      directory: SpaceDirectory,
      snapshot: Awaited<ReturnType<typeof loadSnapshot>>,
    ): void => {
      spaceDirectoryRef.current = directory;
      sessionsRef.current = snapshot.listed.sessions;
      setSpaceDirectory(directory);
      setSessions(snapshot.listed.sessions);
      setProviderRoutes(snapshot.providers);
      setOrganizationRoutes(snapshot.organizations);
      setAgentCatalog(snapshot.catalog);
      setModelInfo(snapshot.models);
      setModelInfoScope(null);
      setProjectListState(projectListStateForSpace(
        directory.activeId,
        (key) => localStorage.getItem(key),
      ));
      if (snapshot.providers) {
        setSetupRequired(!snapshot.providers.current.authenticated);
        setServer((state) => state
          ? { ...state, provider: snapshot.providers!.current.provider, model: snapshot.providers!.current.model }
          : state);
      }
    };
    setSpaceSwitching(true);
    setErr("");
    sessionOpenRequestRef.current += 1;
    agentCatalogRequestRef.current += 1;
    modelInfoRequestRef.current += 1;
    providerRoutesRequestRef.current += 1;
    organizationRoutesRequestRef.current += 1;
    groupsDirectoryRequestRef.current += 1;
    groupsRequestGenerationRef.current += 1;
    groupsActivationRequestRef.current += 1;
    clearEngineBoundSurfaces();
    setProviderRoutes(null);
    setOrganizationRoutes(null);
    clearExtensionDock();
    dispatchGroups({ type: "reset" });
    setGroupsDirectory({ phase: "idle" });
    setQ("");
    try {
      const next = options.activeDirectory ?? await client.useSpace(spaceId, cwd);
      if (next.activeId !== spaceId) {
        throw new Error("the engine returned a different active Space");
      }
      const snapshot = await loadSnapshot(next, spaceId);
      if (stale()) return false;
      commitSnapshot(next, snapshot);
      const candidates = snapshot.listed.sessions
        .filter((session) => isWorkbenchConversation(session) && sessionSpaceId(session, next) === next.activeId)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      const place = zoneRef.current === "projects" ? "projects" : "chat";
      const rememberedId = rememberedSessionsForSpace(next.activeId)[place];
      const preferred = candidates.find((session) => (
        session.id === rememberedId && sessionPlace(session) === place
      )) ?? candidates.find((session) => sessionPlace(session) === place) ?? candidates[0];
      if (preferred) await openSession(preferred.id);
      else {
        sessionOpenRequestRef.current += 1;
        activeRef.current = null;
        setActive(null);
      }
      void refreshGroupsDirectory();
      if (next.activeId === "personal") {
        void refreshAuto();
        void refreshArtifacts();
      }
      return true;
    } catch (error: any) {
      if (!stale()) {
        const detail = String(error?.message ?? error).slice(0, 260);
        try {
          if (!current) throw error;
          const restored = await client.useSpace(current.activeId, cwd);
          const snapshot = await loadSnapshot(restored, current.activeId);
          if (!stale()) {
            commitSnapshot(restored, snapshot);
            if (restored.activeId === "personal") {
              void refreshAuto();
              void refreshArtifacts();
            }
          }
        } catch {
          if (!stale()) {
            spaceDirectoryRef.current = null;
            setSpaceDirectory(null);
            sessionsRef.current = [];
            setSessions([]);
            setAgentCatalog(null);
          }
        }
        if (!stale()) setErr(detail);
      }
      return false;
    } finally {
      if (spaceSwitchRequestRef.current === requestId) {
        spaceSwitchInFlightRef.current = false;
        setSpaceSwitching(false);
      }
    }
  };
  switchSpaceRef.current = switchSpace;

  const runProviderRouteMutation = async <T,>(mutation: () => Promise<T>): Promise<T> => {
    const client = clientRef.current;
    if (!client || spaceSwitchInFlightRef.current) {
      throw new Error(locale === "zh" ? "另一个空间切换仍在进行。" : "Another Space switch is still in progress.");
    }
    if (!discardCurrentExtensionDraft()) {
      throw new Error(locale === "zh" ? "已取消连接切换。" : "Connection switch cancelled.");
    }
    const currentSession = activeRef.current
      ? sessionsRef.current.find((session) => session.id === activeRef.current)
      : undefined;
    if (currentSession) rememberSession(currentSession.id, currentSession);
    const cwd = currentSession?.cwd ?? server?.cwd;
    spaceSwitchInFlightRef.current = true;
    setSpaceSwitching(true);
    setErr("");
    groupsDirectoryRequestRef.current += 1;
    groupsRequestGenerationRef.current += 1;
    groupsActivationRequestRef.current += 1;
    providerRoutesRequestRef.current += 1;
    organizationRoutesRequestRef.current += 1;
    clearEngineBoundSurfaces();
    setProviderRoutes(null);
    setOrganizationRoutes(null);
    dispatchGroups({ type: "reset" });
    setGroupsDirectory({ phase: "idle" });

    let value: T | undefined;
    let mutationError: unknown;
    try {
      value = await mutation();
    } catch (error) {
      mutationError = error;
    } finally {
      // Hand the existing transition shield to the authoritative snapshot transaction below.
      spaceSwitchInFlightRef.current = false;
    }

    let reconciliationError: unknown;
    try {
      if (clientRef.current !== client) throw new Error("the Hara engine changed during the route update");
      const directory = await client.listSpaces(cwd);
      if (!directory) throw new Error("the Hara engine does not support authoritative Spaces");
      const reconciled = await switchSpaceRef.current(directory.activeId, {
        force: true,
        activeDirectory: directory,
      });
      if (!reconciled) throw new Error("the active Space could not be reloaded");
    } catch (error) {
      reconciliationError = error;
      spaceSwitchInFlightRef.current = false;
      setSpaceSwitching(false);
    }
    if (mutationError) throw mutationError;
    if (reconciliationError) throw reconciliationError;
    return value as T;
  };

  /** Open a read-only result, never a live automated conversation. Drop stale navigation responses. */
  const openReplay = useCallback(async (session: {
    id: string;
    title: string;
    sourceName?: string;
    cwd: string;
  }) => {
    const c = clientRef.current;
    if (!c || (spaceDirectoryRef.current?.activeId ?? "personal") !== "personal") return;
    const requestId = ++sessionOpenRequestRef.current;
    const replayIsCurrent = () => clientRef.current === c
      && requestId === sessionOpenRequestRef.current
      && (spaceDirectoryRef.current?.activeId ?? "personal") === "personal"
      && (zoneRef.current === "auto"
        || (zoneRef.current === "settings" && settingsSectionRef.current === "automations"));
    try {
      const result = await c.resumeSession(session.id);
      if (!replayIsCurrent()) return;
      attachedSessionsRef.current.add(session.id);
      setAutoReplay({
        id: session.id,
        title: session.title,
        sourceName: session.sourceName,
        cwd: session.cwd,
        items: result.history.filter((message) => (
          message.role !== "user" || !isInternalUserText(message.text)
        )).map((message) => ({
          ...message,
          text: message.role === "user"
            ? displayHistoryText(message.text)
            : message.text,
        })),
      });
    } catch (error: any) {
      if (replayIsCurrent()) setErr(String(error?.message ?? error));
    }
  }, []);
  const openAutomationReplay = useCallback(async (run: AutomationRun): Promise<void> => {
    if (!auto || auto === "old-server") return;
    const session = auto.sessions.find((candidate) => candidate.id === run.id);
    if (session) await openReplay(session);
  }, [auto, openReplay]);

  const rememberProject = (dir: string, remove = false) => {
    setProjectListState((current) => {
      const spaceId = spaceDirectoryRef.current?.activeId ?? "personal";
      const scoped = current.spaceId === spaceId
        ? current
        : projectListStateForSpace(spaceId, (key) => localStorage.getItem(key));
      const next = setProjectVisible(scoped, dir, !remove);
      persistProjectListState(next, spaceId, (key, value) => localStorage.setItem(key, value));
      return next;
    });
  };

  const removeProjectFromList = (dir: string) => {
    if (!window.confirm([
      `${t("removeProjectConfirm")} “${basename(dir)}”?`,
      "",
      t("removeProjectKeepsData"),
      t("removeProjectRestore"),
    ].join("\n"))) return;

    const current = sessionsRef.current.find((session) => session.id === activeRef.current);
    if (zoneRef.current === "projects" && current?.cwd === dir && !setZone("chat")) return;

    const remembered = rememberedSessionsForSpace();
    const rememberedProjectId = remembered.projects;
    if (rememberedProjectId && sessionsRef.current.find((session) => (
      session.id === rememberedProjectId && session.cwd === dir
    ))) remembered.projects = null;
    rememberProject(dir, true);
  };

  const openProject = async () => {
    const source = sessionsRef.current.find((session) => session.id === activeRef.current);
    const dir = await openDialog({
      directory: true,
      title: locale === "zh" ? "选择 Agent 工作区" : "Choose an Agent workspace",
    });
    if (typeof dir !== "string" || !dir) return;
    // Workspace is an execution boundary behind the current Agent contact, not a separate product
    // destination. Preserve the Agent identity while starting a fresh workspace-bound Session segment.
    setWorkbenchInboxMode("agents");
    setWorkbenchInboxTarget(null);
    if (!setZone("projects")) return;
    const sessionId = await newSession(dir, mainAgentRef(source?.agentRef));
    if (sessionId) rememberProject(dir);
  };

  const importArtifactFile = async (
    kind?: ArtifactKind,
    ownerTarget?: SessionExtensionOwner | "workbench",
  ) => {
    const client = clientRef.current;
    if (!client) return;
    if (!client.supports("artifact.import") && !client.supports("presentation.import")) {
      setArtifacts("old-server");
      setErr(t("artifactNeedsUpdate"));
      return;
    }
    const extensions: Record<ArtifactKind, string[]> = {
      presentation: ["hpres", "json", "md", "markdown", "pptx", "ppt", "odp"],
      spreadsheet: ["xlsx", "xls", "csv", "ods"],
      document: ["docx", "doc", "odt", "rtf", "md", "txt"],
    };
    const selected = await openDialog({
      title: t("importFile"),
      multiple: false,
      filters: [{
        name: kind === "presentation"
          ? t("artifactTypePresentation")
          : kind === "spreadsheet"
            ? t("artifactTypeSpreadsheet")
            : kind === "document"
              ? t("artifactTypeDocument")
              : t("deliverables"),
        extensions: kind ? extensions[kind] : Object.values(extensions).flat(),
      }],
    });
    if (typeof selected !== "string" || !selected) return;
    const sessionOwner = ownerTarget === "workbench"
      ? await ensureWorkbenchArtifactOwner()
      : ownerTarget;
    if (ownerTarget === "workbench" && !sessionOwner) return;
    const surfaceScope = sessionOwner
      ? capturePersonalLocalSurfaceScope(sessionOwner.sessionId)
      : null;
    if (sessionOwner && !surfaceScope) {
      setErr(t("inboxDeliverablesPersonalError"));
      return;
    }
    const sessionSurfaceIsCurrent = () => !surfaceScope || (
      personalLocalSurfaceScopeIsCurrent(surfaceScope)
      && activeRef.current === sessionOwner?.sessionId
      && zoneRef.current === sessionOwner?.place
    );
    const requestId = ++artifactOpenRequestRef.current;
    let nativePresentationImport = false;
    setArtifactBusy("import");
    setErr("");
    try {
      const extension = fileExtension(selected);
      nativePresentationImport = (
        kind === "presentation" && NATIVE_PRESENTATION_IMPORT_EXTENSIONS.has(extension)
      ) || (
        kind === undefined
        && extension !== ".md"
        && NATIVE_PRESENTATION_IMPORT_EXTENSIONS.has(extension)
      );
      if (nativePresentationImport && !client.supports("presentation.import")) {
        throw new Error(t("artifactNeedsUpdate"));
      }
      const imported = nativePresentationImport
        ? await client.importPresentation(selected)
        : await client.importArtifact(selected, kind ? { kind } : undefined);
      const [revisionResult, list, presentationSurface] = await Promise.all([
        client.listArtifactRevisions(imported.artifact.artifactId),
        client.listArtifacts(),
        nativePresentationImport
          ? loadPresentationSurface(
              client,
              imported.artifact.artifactId,
              imported.currentRevision.revisionId,
            )
          : Promise.resolve(null),
      ]);
      const presentation = presentationSurface?.details ?? null;
      const preview = presentationSurface?.preview ?? null;
      const verified = presentation ?? await client.getArtifact(imported.artifact.artifactId);
      if (
        requestId !== artifactOpenRequestRef.current
        || !sessionSurfaceIsCurrent()
      ) return;
      setArtifacts(list ?? "old-server");
      setActiveArtifact(verified);
      setActivePresentation(presentation);
      setPresentationPreviewHtml(preview?.html ?? null);
      setArtifactRevisions(revisionResult.revisions);
      setArtifactValidationReport(null);
      setArtifactExportReceipt(null);
      if (sessionOwner) {
        offerExtensionTab(artifactExtensionFor(verified, sessionOwner));
      } else {
        setActive(null);
        setAutoReplay(null);
        setZone("office");
        setExtensionDock(artifactExtensionFor(verified));
      }
    } catch (error: any) {
      if (requestId === artifactOpenRequestRef.current && sessionSurfaceIsCurrent()) {
        setErr(nativePresentationImport
          ? makeT(locale)(presentationErrorKey(error))
          : makeT(locale)("artifactImportFailed"));
      }
    } finally {
      if (requestId === artifactOpenRequestRef.current) setArtifactBusy("");
    }
  };

  const openArtifact = async (
    artifactId: string,
    sessionOwner?: SessionExtensionOwner,
  ) => {
    const client = clientRef.current;
    if (!client) return;
    const surfaceScope = sessionOwner
      ? capturePersonalLocalSurfaceScope(sessionOwner.sessionId)
      : null;
    if (sessionOwner && !surfaceScope) {
      setErr(t("inboxDeliverablesPersonalError"));
      return;
    }
    const sessionSurfaceIsCurrent = () => !surfaceScope || (
      personalLocalSurfaceScopeIsCurrent(surfaceScope)
      && activeRef.current === sessionOwner?.sessionId
      && zoneRef.current === sessionOwner?.place
    );
    const requestId = ++artifactOpenRequestRef.current;
    let nativePresentationOpen = false;
    setArtifactBusy("open");
    setErr("");
    try {
      const [details, revisionResult] = await Promise.all([
        client.getArtifact(artifactId),
        client.listArtifactRevisions(artifactId),
      ]);
      if (
        requestId !== artifactOpenRequestRef.current
        || !sessionSurfaceIsCurrent()
      ) return;
      let presentation: PresentationArtifactDetails | null = null;
      let previewHtml: string | null = null;
      if (isNativePresentation(details)) {
        nativePresentationOpen = true;
        if (!client.supports("presentation.get") || !client.supports("presentation.preview")) {
          throw new Error(t("artifactNeedsUpdate"));
        }
        const loaded = await loadPresentationSurface(
          client,
          artifactId,
          details.currentRevision.revisionId,
        );
        if (requestId !== artifactOpenRequestRef.current || !sessionSurfaceIsCurrent()) return;
        presentation = loaded.details;
        previewHtml = loaded.preview.html;
      }
      setActiveArtifact(presentation ?? details);
      setActivePresentation(presentation);
      setPresentationPreviewHtml(previewHtml);
      setArtifactRevisions(revisionResult.revisions);
      setArtifactValidationReport(null);
      setArtifactExportReceipt(null);
      if (sessionOwner) {
        offerExtensionTab(artifactExtensionFor(presentation ?? details, sessionOwner));
      } else {
        setActive(null);
        setAutoReplay(null);
        setExtensionDock(artifactExtensionFor(presentation ?? details));
      }
    } catch (error: any) {
      if (requestId === artifactOpenRequestRef.current && sessionSurfaceIsCurrent()) {
        setErr(makeT(locale)(nativePresentationOpen
          ? presentationErrorKey(error)
          : "artifactOpenFailed"));
      }
    } finally {
      if (requestId === artifactOpenRequestRef.current) setArtifactBusy("");
    }
  };

  const verifyActiveArtifact = async () => {
    const client = clientRef.current;
    const details = activeArtifact;
    if (!client || !details) return;
    const nativePresentation = activePresentation?.artifact.artifactId === details.artifact.artifactId
      ? activePresentation
      : null;
    const validationMethod = nativePresentation ? "presentation.validate" : "artifact.validate";
    if (!client.supports(validationMethod)) {
      setErr(t("artifactNeedsUpdate"));
      return;
    }
    const artifactId = details.artifact.artifactId;
    const revisionId = details.currentRevision.revisionId;
    const requestId = ++artifactOpenRequestRef.current;
    setArtifactBusy("verify");
    setErr("");
    try {
      const { report } = nativePresentation
        ? await client.validatePresentation(artifactId, revisionId)
        : await client.validateArtifact(artifactId, revisionId);
      if (requestId === artifactOpenRequestRef.current) {
        setArtifactValidationReport(report);
      }
    } catch (error: any) {
      if (requestId === artifactOpenRequestRef.current) {
        setErr(nativePresentation
          ? makeT(locale)(presentationErrorKey(error, "presentationVerifyFailed"))
          : t("artifactOpenFailed"));
      }
    } finally {
      if (requestId === artifactOpenRequestRef.current) setArtifactBusy("");
    }
  };

  const exportActiveArtifact = async (presentationFormat?: PresentationExportFormat) => {
    const client = clientRef.current;
    const details = activeArtifact;
    if (!client || !details) return;
    const nativePresentation = activePresentation?.artifact.artifactId === details.artifact.artifactId
      ? activePresentation
      : null;
    const validationMethod = nativePresentation ? "presentation.validate" : "artifact.validate";
    const exportMethod = nativePresentation ? "presentation.export" : "artifact.export";
    if (!client.supports(validationMethod) || !client.supports(exportMethod)) {
      setErr(t("artifactNeedsUpdate"));
      return;
    }
    const artifactId = details.artifact.artifactId;
    const revisionId = details.currentRevision.revisionId;
    const requestId = ++artifactOpenRequestRef.current;
    setArtifactBusy("export");
    setErr("");
    try {
      let report = artifactValidationReport;
      if (report?.revisionId !== revisionId || report.snapshotDigest !== details.content.sha256 || report.status !== "pass") {
        const result = nativePresentation
          ? await client.validatePresentation(artifactId, revisionId)
          : await client.validateArtifact(artifactId, revisionId);
        report = result.report;
        if (requestId !== artifactOpenRequestRef.current) return;
        setArtifactValidationReport(report);
      }
      // Advisory authoring findings still permit a receipt-backed JSON source copy. Delivery formats
      // remain fail-closed so an unfinished deck cannot be mistaken for an accepted PDF/HTML/PPTX.
      if (report.status !== "pass" && (!nativePresentation || presentationFormat !== "json" || report.status !== "revise")) return;
      const safeTitle = details.artifact.title
        .replace(/[\\/:*?"<>|]/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 160) || "Hara export";
      const format = nativePresentation ? presentationFormat ?? "pptx" : null;
      const extension = format ?? details.content.extension.slice(1);
      const formatLabels: Record<PresentationExportFormat, string> = {
        json: t("presentationExportJson"),
        html: t("presentationExportHtml"),
        pdf: t("presentationExportPdf"),
        pptx: t("presentationExportPptx"),
      };
      const destinationPath = await saveDialog({
        title: nativePresentation ? formatLabels[format!] : t("artifactExport"),
        defaultPath: `${safeTitle}.${extension}`,
        filters: [{
          name: nativePresentation
            ? formatLabels[format!]
            : `${extension.toUpperCase()} · ${t("artifactRoundtrip")}`,
          extensions: [extension],
        }],
      });
      if (!destinationPath || requestId !== artifactOpenRequestRef.current) return;
      const { receipt } = nativePresentation
        ? await client.exportPresentation({
            artifactId,
            revisionId,
            validationReportId: report.reportId,
            destinationPath,
            format: format!,
          })
        : await client.exportArtifact({
            artifactId,
            revisionId,
            validationReportId: report.reportId,
            destinationPath,
          });
      if (requestId === artifactOpenRequestRef.current) setArtifactExportReceipt(receipt);
    } catch (error: any) {
      if (requestId === artifactOpenRequestRef.current) {
        setErr(nativePresentation
          ? makeT(locale)(presentationErrorKey(error, "presentationExportFailed"))
          : t("artifactOpenFailed"));
      }
    } finally {
      if (requestId === artifactOpenRequestRef.current) setArtifactBusy("");
    }
  };

  const openPresentationInBrowser = () => {
    const details = activePresentation;
    if (!details || !presentationPreviewHtml) return;
    const artifactId = details.artifact.artifactId;
    const revisionId = details.currentRevision.revisionId;
    const currentContext = currentExtensionContext();
    const currentTab = currentContext
      ? activeExtensionTabForContext(extensionDockStateRef.current, currentContext)
      : null;
    if (
      !currentTab
      || currentTab.type !== "artifact"
      || currentTab.owner.artifactId !== artifactId
    ) return;
    const browser: PresentationBrowserExtension = {
      type: "presentation-browser",
      id: presentationBrowserTabId(artifactId, revisionId, currentTab.owner),
      title: safeSurfaceTitle(
        `${details.artifact.title} · ${t("extensionBrowser")}`,
        t("extensionBrowser"),
      ),
      surfaceKind: "browser",
      owner: currentTab.owner,
      mode: "docked",
    };
    warmModule(Promise.all([loadEmbeddedBrowserSurface(), loadExtensionDock()]));
    offerExtensionTab(browser);
  };

  const renderActivePresentationDraft = async (project: PresentationProject): Promise<string> => {
    const client = clientRef.current;
    if (!client || !client.supports("presentation.render")) {
      throw new Error(t("artifactNeedsUpdate"));
    }
    const rendered = await client.renderPresentation(project);
    return rendered.html;
  };

  const choosePresentationImage = async (): Promise<string | null> => {
    try {
      const selected = await openDialog({
        title: t("presentationChooseImage"),
        multiple: false,
        directory: false,
        filters: [{
          name: t("presentationChooseImage"),
          extensions: ["png", "jpg", "jpeg", "webp", "gif"],
        }],
      });
      if (typeof selected !== "string" || !selected) return null;
      return await invoke<string>("read_presentation_image", { path: selected });
    } catch {
      setErr(t("presentationImageFailed"));
      return null;
    }
  };

  const saveActivePresentation = async (project: PresentationProject): Promise<boolean> => {
    const client = clientRef.current;
    const details = activePresentation;
    if (!client || !details) return false;
    if (!client.supports("presentation.update") || !client.supports("presentation.preview")) {
      setErr(t("artifactNeedsUpdate"));
      return false;
    }
    const artifactId = details.artifact.artifactId;
    const baseRevisionId = details.currentRevision.revisionId;
    const savingTabId = contextExtensionDock?.type === "artifact"
      && contextExtensionDock.owner.artifactId === artifactId
      ? contextExtensionDock.id
      : null;
    const requestId = ++artifactOpenRequestRef.current;
    setArtifactBusy("save");
    setErr("");
    try {
      const updated = await client.updatePresentation({ artifactId, baseRevisionId, project });
      const [revisionResult, list, loaded] = await Promise.all([
        client.listArtifactRevisions(artifactId),
        client.listArtifacts(),
        loadPresentationSurface(client, artifactId, updated.currentRevision.revisionId),
      ]);
      if (requestId !== artifactOpenRequestRef.current || clientRef.current !== client) return false;
      const resolved = loaded.details;
      setArtifacts(list ?? "old-server");
      setActiveArtifact(resolved);
      setActivePresentation(resolved);
      setPresentationPreviewHtml(loaded.preview.html);
      setArtifactRevisions(revisionResult.revisions);
      setArtifactValidationReport(null);
      setArtifactExportReceipt(null);
      setExtensionDockState((state) => savingTabId ? updateExtensionTab(state, savingTabId, (current) => {
        const owner = current.type === "artifact" && current.owner.place !== "office"
          ? { place: current.owner.place, sessionId: current.owner.sessionId, cwd: current.owner.cwd }
          : undefined;
        return {
          ...artifactExtensionFor(resolved, owner),
          mode: current.mode,
          dirty: false,
        };
      }) : state);
      return true;
    } catch (error: any) {
      if (requestId === artifactOpenRequestRef.current) {
        setErr(makeT(locale)(presentationErrorKey(error, "presentationSaveFailed")));
      }
      return false;
    } finally {
      if (requestId === artifactOpenRequestRef.current) setArtifactBusy("");
    }
  };

  const assistantCreationRef = useRef(false);
  const startNewAssistantConversation = async (): Promise<string | null> => {
    if (!setZone("chat")) return null;
    if (!home || assistantCreationRef.current) return null;
    assistantCreationRef.current = true;
    setAssistantCreating(true);
    try {
      return await newSession(`${home}/.hara/workspace`);
    } catch (error: any) {
      setErr(String(error?.message ?? error));
      return null;
    } finally {
      assistantCreationRef.current = false;
      setAssistantCreating(false);
    }
  };

  /** Start a fresh guided conversation that previews a custom skill before any file is written. */
  const startSkillCreation = async () => {
    const sessionId = await startNewAssistantConversation();
    if (!sessionId) return;
    updateComposerDraft(sessionId, (draft) => ({
      ...draft,
      text: t("skillCreationPrompt"),
    }));
  };

  /** Let the main assistant discuss a new colleague; opening the draft neither sends nor creates. */
  const startAgentCreation = async () => {
    if (!home || assistantCreationRef.current) return;
    assistantCreationRef.current = true;
    setAssistantCreating(true);
    try {
      await openGuidedAgentCreation({
        context: () => ({
          engine: clientRef.current?.connected ? clientRef.current : null,
          spaceId: spaceDirectoryRef.current?.activeId ?? "",
          spaceRevision: spaceSwitchRequestRef.current,
          switching: spaceSwitchInFlightRef.current,
          canCreate: supportsGuidedAgentCreation(clientRef.current),
        }),
        openMainConversation: async () => {
          if (!setZone("chat")) return null;
          const directory = spaceDirectoryRef.current;
          const target = reusableAgentCreationConversation(
            sessionsRef.current.filter((session) => sessionSpaceId(session, directory) === "personal"),
            `${home}/.hara/workspace`,
            (id) => Boolean(busyRef.current[id] || readOnlySessionsRef.current[id]),
            composerDrafts,
          );
          if (target) {
            await openSession(target.id);
            return target.id;
          }
          // A busy/read-only chat or an existing draft gets a fresh segment, not an overwrite.
          return newSession(`${home}/.hara/workspace`, "main");
        },
        selected: (id) => activeRef.current === id && zoneRef.current === "chat"
          && !busyRef.current[id] && !readOnlySessionsRef.current[id],
        stageDraft: (id, stillCurrent) => {
          setWorkbenchInboxMode("agents");
          setWorkbenchInboxTarget(null);
          setContactDirectoryOpen(false);
          setQ("");
          updateComposerDraft(id, (draft) => stillCurrent()
            ? agentCreationDraft(draft, t("agentCreationPrompt")) : draft);
        },
        focusComposer: (stillCurrent) => {
          requestAnimationFrame(() => { if (stillCurrent()) inputRef.current?.focus(); });
        },
      });
    } catch (error: any) {
      setErr(String(error?.message ?? error));
    } finally {
      assistantCreationRef.current = false;
      setAssistantCreating(false);
    }
  };

  /** Office creates through the same conversational Workbench; the right Dock is the result surface. */
  const startPresentationWorkbench = async (template?: PresentationTemplate) => {
    if (!supportsNativePresentationWorkspace(clientRef.current)) {
      const ready = await ensurePresentationWorkspaceRef.current();
      if (!ready) return;
    }
    const sessionId = await startNewAssistantConversation();
    if (!sessionId) return;
    const templateInstructionKeys: Record<PresentationTemplate, Key> = {
          pitch: "presentationTemplatePitchInstruction",
          report: "presentationTemplateReportInstruction",
          technical: "presentationTemplateTechnicalInstruction",
          visual: "presentationTemplateVisualInstruction",
        };
    const templateInstruction = template
      ? t(templateInstructionKeys[template])
      : "";
    updateComposerDraft(sessionId, (draft) => ({
      ...draft,
      text: templateInstruction
        ? `${t("presentationWorkbenchPrompt")}\n\n${templateInstruction}`
        : t("presentationWorkbenchPrompt"),
    }));
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  /** Resume the current assistant conversation; create one only when none exists yet. */
  const openAssistant = async (): Promise<string | null> => {
    if (!setZone("chat")) return null;
    const directory = spaceDirectoryRef.current;
    const activeSpace = directory?.activeId ?? "personal";
    const cur = assistantZone(
      sessionsRef.current.filter((session) => sessionSpaceId(session, directory) === activeSpace),
    ).current;
    if (cur) {
      await openSession(cur.id);
      return cur.id;
    }
    return startNewAssistantConversation();
  };

  /** Resolve a real Personal-space conversation before attaching a visual deliverable surface. */
  const ensureWorkbenchArtifactOwner = async (): Promise<SessionExtensionOwner | null> => {
    if (spaceDirectoryRef.current?.activeId !== "personal") {
      setErr(t("inboxDeliverablesPersonalError"));
      return null;
    }
    const currentId = activeRef.current;
    const current = currentId ? personalLocalSurfaceSession(currentId) : null;
    const currentPlace = current ? sessionPlace(current) : null;
    if (
      current
      && (currentPlace === "chat" || currentPlace === "projects")
      && zoneRef.current === currentPlace
    ) {
      return {
        place: currentPlace,
        sessionId: current.id,
        cwd: current.cwd,
      };
    }

    const sessionId = await openAssistant();
    const session = sessionId ? personalLocalSurfaceSession(sessionId) : null;
    const place = session ? sessionPlace(session) : null;
    if (!session || (place !== "chat" && place !== "projects")) return null;
    return { place, sessionId: session.id, cwd: session.cwd };
  };

  const importDeliverableIntoWorkbench = async (kind?: ArtifactKind) =>
    importArtifactFile(kind, "workbench");

  const openDeliverableInWorkbench = async (artifactId: string) => {
    const owner = await ensureWorkbenchArtifactOwner();
    if (owner) await openArtifact(artifactId, owner);
  };

  const attachmentSequenceRef = useRef(0);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [composerDragActive, setComposerDragActive] = useState(false);
  const composerDropBusyRef = useRef(false);
  const classifyDroppedComposerAttachmentsRef = useRef<
    (paths: string[]) => Promise<ComposerAttachment[]>
  >(async () => []);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelConnectionPickerMode, setModelConnectionPickerMode] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  useEffect(() => {
    if (!settingsOpen || setSec !== "providers") setProviderSettingsConnectionFocus(undefined);
  }, [settingsOpen, setSec]);
  const openModelConnections = (profileId?: string): boolean => {
    if (!setZone("settings")) return false;
    setSetSec("providers");
    setModelPickerOpen(false);
    setProviderSettingsConnectionFocus((current) => profileId
      ? { profileId, request: (current?.request ?? 0) + 1 }
      : undefined);
    return true;
  };
  const nextAttachmentId = () =>
    `attachment-${Date.now()}-${++attachmentSequenceRef.current}`;
  const attachmentFeatureReady = clientRef.current?.supportsFeature(ATTACHMENT_FEATURE) ?? false;
  const agentCreateReady = clientRef.current?.supports("agents.create") ?? false;
  const guidedAgentCreateReady = supportsGuidedAgentCreation(clientRef.current);
  const agentBlueprintFeatureReady = clientRef.current?.supportsFeature(AGENT_BLUEPRINT_FEATURE) ?? false;
  const activeReadOnlySession = active ? readOnlySessions[active] : undefined;
  const openConnectionPicker = () => {
    setAttachmentMenuOpen(false);
    setModelSearch("");
    setModelConnectionPickerMode(true);
    setModelPickerOpen(true);
    void refreshProviderRoutes(activeSession?.cwd).catch(() => {});
    void refreshOrganizationRoutes(activeSession?.cwd).catch(() => {});
  };
  const activeModelInfo = active && modelInfoScope === active ? modelInfo : null;
  const activeStagedModelChange = active ? stagedModelChanges[active] : undefined;
  const activeModelUnavailable = activeModelInfo?.currentAvailable === false
    && !activeStagedModelChange;
  const activeStagedModelEntry = activeStagedModelChange
    ? activeModelInfo?.entries?.find((entry) => entry.id === activeStagedModelChange.model)
    : undefined;
  const activeComposerAttachmentCapabilities = activeStagedModelChange
    ? activeStagedModelEntry?.attachmentCapabilities
      ?? (activeStagedModelChange.model === activeModelInfo?.current
        ? activeModelInfo?.attachmentCapabilities
        : undefined)
    : activeModelInfo?.attachmentCapabilities;
  const activeComposerEffortLevels = activeStagedModelChange
    ? activeStagedModelEntry?.effortLevels
      ?? (activeStagedModelChange.model === activeModelInfo?.current
        ? activeModelInfo?.effortLevels
        : [])
    : activeModelInfo?.effortLevels ?? [];
  const activeAttachmentIssue = composerAttachmentIssue(
    pendingAttachments,
    activeComposerAttachmentCapabilities,
    attachmentFeatureReady,
  );
  const activeDraftContentCanSend = !activeReadOnlySession
    && !activeModelUnavailable
    && composerCanSend(activeDraft, activeAttachmentIssue);
  const requireAttachmentFeature = (): boolean => {
    if (clientRef.current?.supportsFeature(ATTACHMENT_FEATURE)) return true;
    setErr(attachmentIssueText(locale, "engine-update-required"));
    return false;
  };
  const addComposerAttachments = useCallback((
    sessionId: string,
    additions: ComposerAttachment[],
  ) => {
    updateComposerDraft(sessionId, (draft) => ({
      ...draft,
      attachments: appendComposerAttachments(draft.attachments, additions),
    }));
  }, [updateComposerDraft]);
  const pickComposerFiles = async (
    kind: "image" | "file",
  ): Promise<ComposerAttachment[]> => {
    if (!requireAttachmentFeature()) return [];
    try {
      const selected = await openDialog({
        title: kind === "image"
          ? (locale === "zh" ? "选择图片" : "Choose images")
          : (locale === "zh" ? "选择文件" : "Choose files"),
        multiple: true,
        ...(kind === "image"
          ? {
              filters: [{
                name: locale === "zh" ? "图片" : "Images",
                extensions: ["png", "jpg", "jpeg", "gif", "webp"],
              }],
            }
          : {}),
      });
      const paths = typeof selected === "string"
        ? [selected]
        : Array.isArray(selected) ? selected : [];
      if (!paths.length) return [];
      const classified = await invoke<ClassifiedAttachmentPath[]>(
        "classify_attachment_paths",
        { paths },
      );
      return classified
        .filter((entry) => entry.kind === "file")
        .map((entry) => composerAttachment(
          entry.path,
          kind,
          nextAttachmentId(),
          undefined,
          entry.byteSize,
        ));
    } catch (error: any) {
      setErr(String(error?.message ?? error));
      return [];
    }
  };
  const pickComposerDirectory = async (): Promise<ComposerAttachment[]> => {
    if (!requireAttachmentFeature()) return [];
    try {
      const selected = await openDialog({
        title: locale === "zh" ? "添加目录作为本轮参考" : "Add a folder as reference material",
        directory: true,
        multiple: false,
      });
      return typeof selected === "string" && selected
        ? [composerAttachment(selected, "directory", nextAttachmentId())]
        : [];
    } catch (error: any) {
      setErr(String(error?.message ?? error));
      return [];
    }
  };
  const persistPastedImages = async (
    e: React.ClipboardEvent,
  ): Promise<ComposerAttachment[]> => {
    const files = [...(e.clipboardData?.items ?? [])].filter((it) => it.kind === "file" && it.type.startsWith("image/"));
    if (!files.length) return [];
    e.preventDefault();
    if (!requireAttachmentFeature()) return [];
    const additions: ComposerAttachment[] = [];
    const maxBytes = maxImageAttachmentBytes(activeModelInfo?.attachmentCapabilities);
    for (const it of files) {
      const f = it.getAsFile();
      if (!f) continue;
      if (f.size > maxBytes) {
        setErr(attachmentIssueText(locale, "image-too-large"));
        continue;
      }
      try {
        const b64 = await new Promise<string>((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result).split(",")[1] ?? "");
          r.onerror = rej;
          r.readAsDataURL(f);
        });
        const path = await invoke<string>("write_temp_image", { dataBase64: b64 });
        additions.push(composerAttachment(path, "image", nextAttachmentId(), f.type, f.size));
      } catch (err: any) {
        setErr(String(err?.message ?? err));
      }
    }
    return additions;
  };
  const classifyDroppedComposerAttachments = async (
    paths: string[],
  ): Promise<ComposerAttachment[]> => {
    if (!paths.length || !requireAttachmentFeature()) return [];
    try {
      const classified = await invoke<ClassifiedAttachmentPath[]>(
        "classify_attachment_paths",
        { paths },
      );
      return classified
        .filter((entry) => entry.kind === "file" || entry.kind === "directory")
        .map((entry) => composerAttachment(
          entry.path,
          entry.kind,
          nextAttachmentId(),
          undefined,
          entry.byteSize,
        ));
    } catch (error: any) {
      setErr(String(error?.message ?? error));
      return [];
    }
  };
  classifyDroppedComposerAttachmentsRef.current = classifyDroppedComposerAttachments;

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const sessionId = activeRef.current;
        const canAttach = !!sessionId && !readOnlySessionsRef.current[sessionId];
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setComposerDragActive(canAttach);
          return;
        }

        setComposerDragActive(false);
        if (
          event.payload.type !== "drop"
          || !event.payload.paths.length
          || !sessionId
          || !canAttach
          || composerDropBusyRef.current
        ) return;

        const targetSessionId = sessionId;
        const paths = event.payload.paths;
        composerDropBusyRef.current = true;
        void classifyDroppedComposerAttachmentsRef.current(paths)
          .then((additions) => {
            // Classification crosses the native boundary. Never let a late result land in a different
            // conversation or bypass a session that became replay-only while the drop was in flight.
            if (
              !additions.length
              || activeRef.current !== targetSessionId
              || readOnlySessionsRef.current[targetSessionId]
            ) return;
            addComposerAttachments(targetSessionId, additions);
          })
          .finally(() => {
            composerDropBusyRef.current = false;
          });
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => {
        // Browser preview does not expose native filesystem drops. Picker and paste remain available.
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [addComposerAttachments]);

  useEffect(() => {
    if (!active || activeReadOnlySession) setComposerDragActive(false);
  }, [active, activeReadOnlySession]);

  const attachPickedFiles = async (kind: "image" | "file") => {
    const sessionId = activeRef.current;
    if (!sessionId) return;
    setAttachmentMenuOpen(false);
    const additions = await pickComposerFiles(kind);
    if (additions.length) addComposerAttachments(sessionId, additions);
  };
  const attachPickedDirectory = async () => {
    const sessionId = activeRef.current;
    if (!sessionId) return;
    setAttachmentMenuOpen(false);
    const additions = await pickComposerDirectory();
    if (additions.length) addComposerAttachments(sessionId, additions);
  };
  const pasteImages = async (e: React.ClipboardEvent) => {
    const sessionId = activeRef.current;
    if (!sessionId) return;
    const additions = await persistPastedImages(e);
    if (additions.length) addComposerAttachments(sessionId, additions);
  };

  /** Replace a session's transcript from a serve-returned history (compact / rewind). */
  const loadHistory = (sessionId: string, history: ClientHistoryMessage[], tailNotice?: string) => {
    setTranscripts((tr) => {
      const next = {
        ...tr,
        [sessionId]: [
        ...history.map((m): ConversationItem =>
          m.role === "user"
            ? {
                kind: "user",
                text: displayHistoryText(m.text),
                ...(m.attachments?.length ? { attachments: m.attachments } : {}),
              }
            : { kind: "text", text: m.text },
        ),
        ...(tailNotice
          ? [{ kind: "notice", text: tailNotice } as ConversationItem]
          : []),
        ],
      };
      transcriptsRef.current = next;
      return next;
    });
  };

  const compactNow = async () => {
    const c = clientRef.current;
    if (!c || !active || busy[active]) return;
    setSessionBusy(active, true);
    try {
      const r = await c.compactSession(active);
      loadHistory(active, r.history, t("compacted"));
      setCtxMap((m) => ({ ...m, [active]: r.ctx }));
    } catch (e: any) {
      push(active, (items) => [...items, { kind: "notice", text: `compact: ${e?.message ?? e}` }]);
    } finally {
      setSessionBusy(active, false);
    }
  };

  /** Rewind to before the user message at transcript index i (codex thread/rollback). */
  const rewindHere = async (i: number) => {
    const c = clientRef.current;
    if (!c || !active || busy[active]) return;
    if (!window.confirm(t("rewindConfirm"))) return;
    const items = transcripts[active] ?? [];
    const n = persistedUserTurnsFrom(items, i); // n-th-most-recent server-persisted user turn
    try {
      const r = await c.rewindSession(active, n);
      loadHistory(active, r.history);
    } catch (e: any) {
      push(active, (list) => [...list, { kind: "notice", text: `rewind: ${e?.message ?? e}` }]);
    }
  };

  /** Composer autocomplete tracking: a bare leading /command opens the skill popup; an @token under
   *  the caret opens the fuzzy file popup; anything else closes whatever is open. */
  const trackComposer = (val: string, caret: number) => {
    const slash = /^\/([\w-]{0,40})$/.exec(val);
    if (slash && active) {
      const token = slash[1].toLowerCase();
      const show = (skills: SkillInfo[]) => {
        const items = skills
          .filter((s) => s.id.toLowerCase().startsWith(token))
          .slice(0, 8)
          .map((s) => ({ v: s.id, hint: s.description }));
        setAc({ open: items.length > 0, items, sel: 0, mode: "skill" });
      };
      if (skillsRef.current) show(skillsRef.current);
      else
        void clientRef.current
          ?.listSkills(sessionsRef.current.find((s) => s.id === active)?.cwd)
          .then((r) => {
            skillsRef.current = r.skills;
            show(r.skills);
          })
          .catch(() => {});
      return;
    }
    const m = /(^|[\s(])@([\w./-]{0,60})$/.exec(val.slice(0, caret));
    if (!m || !active) {
      if (ac.open) setAc((a) => ({ ...a, open: false }));
      return;
    }
    const token = m[2];
    if (acTimer.current) window.clearTimeout(acTimer.current);
    acTimer.current = window.setTimeout(() => {
      void clientRef.current
        ?.filesSearch(token, { sessionId: active, limit: 8 })
        .then((r) => r && setAc({ open: r.files.length > 0, items: r.files.map((f) => ({ v: f })), sel: 0, mode: "file" }))
        .catch(() => {});
    }, 120);
  };

  /** Insert the picked item: file mode replaces the @token before the caret; skill mode replaces the
   *  whole input with "/skill-id ". */
  const pickMention = (v: string) => {
    const el = inputRef.current;
    let head: string;
    let next: string;
    if (ac.mode === "skill") {
      head = `/${v} `;
      next = head;
    } else {
      const caret = el?.selectionStart ?? input.length;
      head = input.slice(0, caret).replace(/@[\w./-]{0,60}$/, `@${v} `);
      next = head + input.slice(caret);
    }
    setInput(next);
    setAc((a) => ({ ...a, open: false }));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(head.length, head.length);
    });
  };

  const sendMsg = async () => {
    const text = input.trim();
    if (!active || (!text && pendingAttachments.length === 0)) return;
    if (activeAttachmentIssue) {
      setErr(attachmentIssueText(locale, activeAttachmentIssue));
      return;
    }
    const sessionId = active;
    const attachments = pendingAttachments;
    const selected = sessionsRef.current.find((session) => session.id === sessionId);
    const scheduleDraft = attachments.length === 0 && zoneRef.current === "chat" && selected?.agentRef
      ? parseColleagueScheduleRequest(text)
      : null;
    if (scheduleDraft && selected?.agentRef) {
      if (!clientRef.current?.supportsFeature("automations.colleague-owner.v1")) {
        setErr(locale === "zh" ? "请先更新 Hara 引擎，以确保定时真正挂在这位同事上。" : "Update the Hara engine to bind schedules to this colleague.");
        return;
      }
      setPendingColleagueSchedule({ sessionId, agentRef: selected.agentRef, draft: scheduleDraft });
      setColleagueScheduleError("");
      updateComposerDraft(sessionId, () => emptyComposerDraft());
      return;
    }
    updateComposerDraft(sessionId, () => emptyComposerDraft());
    setAc((a) => ({ ...a, open: false }));
    setAttachmentMenuOpen(false);
    setModelPickerOpen(false);
    if (
      busy[sessionId]
      && attachments.length > 0
      && !clientRef.current?.supports("session.submit")
    ) {
      enqueueInput(sessionId, {
        id: nextPendingInputId(),
        text,
        wireText: textWithActiveWorkObject(sessionId, text),
        attachments,
      });
      return;
    }
    try {
      if (attachments.length) {
        const submission = await sendText(sessionId, text, attachments);
        if (submission === "failed") {
          updateComposerDraft(sessionId, (draft) => ({
            text: text
              ? (draft.text ? `${text}\n${draft.text}` : text)
              : draft.text,
            attachments: appendComposerAttachments(attachments, draft.attachments),
          }));
        }
      } else {
        await submitSessionText(sessionId, text);
      }
    } catch (error: any) {
      updateComposerDraft(sessionId, (draft) => ({
        text: text
          ? (draft.text ? `${text}\n${draft.text}` : text)
          : draft.text,
        attachments: appendComposerAttachments(attachments, draft.attachments),
      }));
      setErr(String(error?.message ?? error));
    }
  };

  const confirmColleagueSchedule = async () => {
    const pending = pendingColleagueSchedule;
    const client = clientRef.current;
    if (!pending || !client || colleagueScheduleBusy) return;
    if (!client.supportsFeature("automations.colleague-owner.v1")
      || sessionsRef.current.find((session) => session.id === pending.sessionId)?.agentRef !== pending.agentRef) {
      setColleagueScheduleError(locale === "zh" ? "同事会话已改变，请重新发起定时。" : "The colleague conversation changed. Start again.");
      return;
    }
    setColleagueScheduleBusy(true);
    setColleagueScheduleError("");
    try {
      await client.validateAutomationSchedule(pending.draft.schedule, pending.draft.tz);
      await client.addAutomationDraft({ ...pending.draft, mode: "print", ownerBotId: pending.agentRef, sessionId: pending.sessionId });
      await refreshAuto();
      setColleagueScheduleNotice({ sessionId: pending.sessionId, name: pending.draft.name });
      setPendingColleagueSchedule(null);
    } catch (cause) {
      setColleagueScheduleError(String(cause instanceof Error ? cause.message : cause).slice(0, 240));
    } finally {
      setColleagueScheduleBusy(false);
    }
  };

  const startFromWorkbench = async ({
    prompt,
    draftText,
    attachments,
  }: WorkStarterSubmission) => {
    if (starterBusy) return;
    setStarterBusy(true);
    setErr("");
    let sessionId: string | null = null;
    const restoreDraft = () => {
      if (!sessionId) return;
      updateComposerDraft(sessionId, (draft) => ({
        text: draftText
          ? (draft.text ? `${draftText}\n${draft.text}` : draftText)
          : draft.text,
        attachments: appendComposerAttachments(attachments, draft.attachments),
      }));
    };
    try {
      sessionId = await openAssistant();
      if (!sessionId) throw new Error(locale === "zh" ? "工作助理尚未准备好，请稍后重试。" : "The work assistant is not ready yet. Please try again.");
      if (attachments.length) {
        const structuredAttachmentsSupported = clientRef.current?.supportsFeature(ATTACHMENT_FEATURE) ?? false;
        const nextModelInfo = attachments.some((attachment) => attachment.kind === "image")
          ? await refreshModelInfo({ sessionId })
          : undefined;
        const issue = composerAttachmentIssue(
          attachments,
          nextModelInfo?.attachmentCapabilities,
          structuredAttachmentsSupported,
        );
        if (issue) throw new Error(attachmentIssueText(locale, issue));
      }
      const submission = await sendText(sessionId, prompt, attachments);
      if (submission === "failed") restoreDraft();
    } catch (error: any) {
      restoreDraft();
      setErr(String(error?.message ?? error));
    } finally {
      setStarterBusy(false);
    }
  };

  const answer = async (
    sessionId: string,
    approvalId: string,
    verdict: ApprovalVerdict,
    commandId?: string,
  ) => {
    const c = clientRef.current;
    if (!c?.connected) {
      throw new Error(
        locale === "zh"
          ? "Hara 引擎已断开，审批未提交。重新连接后请重新确认。"
          : "The Hara engine disconnected, so the approval was not submitted. Reconnect and review it again.",
      );
    }
    const switchGeneration = spaceSwitchRequestRef.current;
    const currentApproval = (transcriptsRef.current[sessionId] ?? []).find((entry) => entry.kind === "approval" && entry.approvalId === approvalId);
    if (verdict !== "task" && currentApproval?.kind === "approval" && currentApproval.taskApprovalCommandId) {
      throw new Error("The task permission result is uncertain. Retry the same task choice or revoke its permission.");
    }
    if (verdict === "task") {
      const item = currentApproval;
      if (activeRef.current !== sessionId || readOnlySessionsRef.current[sessionId] || !commandId
        || item?.kind !== "approval" || item.answered || !offeredTaskApproval(item, supportsTaskApprovals(c))
        || (item.taskApprovalCommandId && item.taskApprovalCommandId !== commandId)) {
        throw new Error("This task permission request is no longer available in the current session.");
      }
      // Retain the local intent even if the ACK is lost, including across foreground resume.
      push(sessionId, (items) => items.map((entry) => entry.kind === "approval" && entry.approvalId === approvalId
        ? { ...entry, taskApprovalCommandId: commandId } : entry));
      const submittedRevision = taskApprovalRevisionClock.capture(sessionId);
      const result = await c.approveForTask(approvalId, sessionId, commandId);
      if (!validTaskApprovalState(result.taskApprovalState)) throw new Error("The task permission state was not confirmed. Retry the same choice.");
      if (clientRef.current === c && spaceSwitchRequestRef.current === switchGeneration) {
        setTaskApprovalStates((current) => projectTaskApprovalReceipt(current, sessionId, result.taskApprovalState,
          submittedRevision, taskApprovalRevisionClock.current(sessionId)));
      }
    } else {
      await c.approvalReply(approvalId, verdict !== "deny", verdict === "always");
    }
    if (clientRef.current === c && spaceSwitchRequestRef.current === switchGeneration) {
      push(sessionId, (items) => items.map((it) => (it.kind === "approval" && it.approvalId === approvalId ? { ...it, answered: verdict } : it)));
    }
  };

  const stopTurn = async (sessionId: string): Promise<boolean> => {
    const c = clientRef.current;
    if (!c) return false;
    interruptedSessionsRef.current.add(sessionId);
    try {
      await c.interrupt(sessionId);
      return true;
    } catch (error) {
      interruptedSessionsRef.current.delete(sessionId);
      setErr(String(error));
      return false;
    }
  };

  const changeModel = async (model?: string, effort?: string) => {
    if (!clientRef.current?.connected || !active) return;
    const sessionId = active;
    const session = sessionsRef.current.find((candidate) => candidate.id === sessionId);
    if (!session) return;
    const staged = stagedModelChangesRef.current[sessionId];
    const nextModel = model || staged?.model || session.model;
    // Choosing a model resets effort to automatic, matching Serve's established picker contract.
    // Choosing only effort preserves a previously staged model for the same next turn.
    const nextEffort = model !== undefined
      ? (effort ?? "")
      : (effort ?? staged?.effort ?? sessEffort[sessionId] ?? "");
    const unchanged = !staged
      && nextModel === session.model
      && nextEffort === (sessEffort[sessionId] ?? "");
    if (model !== undefined && nextModel !== session.model
      && conversationHasNativeImages(transcriptsRef.current[sessionId] ?? [])
      && (modelInfoScope !== sessionId
        || modelInfo?.entries?.find((entry) => entry.id === nextModel)?.attachmentCapabilities?.image.mode !== "native")) {
      setErr(locale === "zh"
        ? "当前历史含原生图片，请选择支持原生图片的模型。原模型未改变。"
        : "History contains native images. Choose an image-native model; the original model is unchanged.");
      return;
    }
    setModelPickerOpen(false);
    setModelSearch("");
    if (unchanged) return;

    stageModelChange(sessionId, nextModel, nextEffort);
    if (!busyRef.current[sessionId]) {
      try {
        await flushStagedModelChange(sessionId);
      } catch (error: any) {
        push(sessionId, (items) => [...items, {
          kind: "notice",
          text: locale === "zh"
            ? `模型切换发生意外错误：${error?.message ?? error}`
            : `Unexpected model switch error: ${error?.message ?? error}`,
        }]);
      }
    }
  };

  const changeApproval = async (approval: ApprovalMode) => {
    const client = clientRef.current;
    const sessionId = activeRef.current;
    if (!client || !sessionId) return;
    if (!client.supports("session.set-approval")) {
      setErr(locale === "zh"
        ? "当前 Hara 引擎不支持会话权限切换，请先更新 Desktop。"
        : "This Hara engine does not support per-conversation permission switching. Update Desktop first.");
      return;
    }
    if (busyRef.current[sessionId]) {
      setErr(locale === "zh"
        ? "当前任务仍在执行，请在本轮结束后切换权限模式。"
        : "The current task is still running. Change permission mode after this turn finishes.");
      return;
    }
    try {
      const result = await client.setSessionApproval(sessionId, approval);
      rememberSessionApproval(sessionId, result.approval);
      setErr("");
    } catch (error: any) {
      setErr(locale === "zh"
        ? `权限模式切换失败：${error?.message ?? error}`
        : `Permission mode switch failed: ${error?.message ?? error}`);
    }
  };

  /** A capability panel is project work. Settings may launch it only when a real project owner exists. */
  const openPanel = async (pluginName: string, spec: PanelSpec) => {
    if (pluginsRef.current?.find((plugin) => plugin.name === pluginName)?.enabled !== true) {
      setErr(locale === "zh" ? "该能力已停用，不能启动它的工作面板。" : "This capability is disabled, so its work panel cannot be started.");
      return;
    }
    const projectSessionId = rememberedSessionsForSpace().projects;
    const projectSession = projectSessionId
      ? sessionsRef.current.find((session) => session.id === projectSessionId)
      : undefined;
    if (!projectSession || sessionPlace(projectSession) !== "projects") {
      setErr(locale === "zh"
        ? "先打开一个项目，再从能力中心启动工作面板。面板不会在没有项目归属时运行。"
        : "Open a project before starting this work panel. A panel never runs without a project owner.");
      setZone("projects");
      return;
    }
    if (!discardCurrentExtensionDraft()) return;
    const projectClient = clientRef.current;
    if (!projectClient) {
      setErr(locale === "zh" ? "Hara 引擎尚未连接。" : "The Hara engine is not connected.");
      return;
    }
    const launchZone = zoneRef.current;
    const assertPanelLaunchContext = () => {
      const currentProjectId = rememberedSessionsForSpace().projects;
      const currentProject = currentProjectId
        ? sessionsRef.current.find((session) => session.id === currentProjectId)
        : undefined;
      if (
        clientRef.current !== projectClient
        || zoneRef.current !== launchZone
        || !currentProject
        || currentProject.id !== projectSession.id
        || sessionPlace(currentProject) !== "projects"
        || currentProject.cwd !== projectSession.cwd
      ) {
        throw new Error(locale === "zh"
          ? "项目上下文已变化，请在当前项目中重新启动该面板。"
          : "The project context changed. Start the panel again from the current project.");
      }
      if (pluginsRef.current?.find((plugin) => plugin.name === pluginName)?.enabled !== true) {
        throw new Error(locale === "zh"
          ? "该能力已停用，不能启动它的工作面板。"
          : "This capability is disabled, so its work panel cannot be started.");
      }
    };
    warmModule(loadExtensionDock());
    setPanelBusy(panelOperationKey(pluginName, spec.id));
    try {
      // The Settings catalog is descriptive, not an execution authority. Ask Serve which panels
      // actually match this exact project and execute only the authoritative returned descriptor.
      const detected = await projectClient.projectPanels({ sessionId: projectSession.id });
      assertPanelLaunchContext();
      const applicable = detected?.cwd === projectSession.cwd
        ? detected.panels.find((panel) => panel.plugin === pluginName && panel.id === spec.id)
        : undefined;
      if (!applicable) {
        throw new Error(locale === "zh"
          ? "该面板不适用于当前项目；请打开包含其识别文件的项目后重试。"
          : "This panel does not apply to the current project. Open a project with its detection markers and try again.");
      }
      const url = await invoke<string>("start_panel", {
        command: applicable.command,
        args: applicable.args ?? [],
        cwd: projectSession.cwd,
        portHint: applicable.port ?? null,
      });
      // start_panel may take up to 20 seconds. Never revive stale work after navigation, disconnect,
      // project replacement, or capability disablement during that wait.
      assertPanelLaunchContext();
      zoneRef.current = "projects";
      sessionOpenRequestRef.current += 1;
      setZoneRaw("projects");
      setActive(projectSession.id);
      localStorage.setItem("hara.zone", "projects");
      setExtensionLoading(true);
      setExtensionDock(panelExtensionFor(
        applicable,
        url,
        { place: "projects", sessionId: projectSession.id, cwd: projectSession.cwd },
      ));
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setPanelBusy("");
    }
  };

  /** Toggle the project-owned extension screen; it can never migrate to another session implicitly. */
  const toggleExtensionPanel = async (spec: ProjectPanel, cwd: string) => {
    if (!active) return;
    const ownerSessionId = active;
    const openTab = extensionDockState.tabs.find((tab) =>
      tab.type === "legacy-panel"
      && tab.plugin === spec.plugin
      && tab.owner.sessionId === ownerSessionId
      && tab.id === `panel:${ownerSessionId}:${spec.plugin}:${spec.id}`);
    if (openTab) {
      setExtensionDockState((state) => closeExtensionTab(state, openTab.id));
      return;
    }
    const plugin = pluginsRef.current?.find((candidate) => candidate.name === spec.plugin);
    if (plugin && !plugin.enabled) {
      setErr(locale === "zh" ? "该能力已停用，不能启动它的工作面板。" : "This capability is disabled, so its work panel cannot be started.");
      return;
    }
    if (!discardCurrentExtensionDraft()) return;
    const launchGeneration = sessionOpenRequestRef.current;
    const assertDirectPanelLaunchContext = () => {
      const currentProjectId = rememberedSessionsForSpace().projects;
      const currentProject = currentProjectId
        ? sessionsRef.current.find((session) => session.id === currentProjectId)
        : undefined;
      if (
        sessionOpenRequestRef.current !== launchGeneration
        || zoneRef.current !== "projects"
        || !currentProject
        || currentProject.id !== ownerSessionId
        || sessionPlace(currentProject) !== "projects"
        || currentProject.cwd !== cwd
      ) {
        throw new Error(locale === "zh"
          ? "项目上下文已变化，请在当前项目中重新启动该面板。"
          : "The project context changed. Start the panel again from the current project.");
      }
      if (pluginsRef.current?.find((candidate) => candidate.name === spec.plugin)?.enabled === false) {
        throw new Error(locale === "zh"
          ? "该能力已停用，不能启动它的工作面板。"
          : "This capability is disabled, so its work panel cannot be started.");
      }
    };
    warmModule(loadExtensionDock());
    setPanelBusy(panelOperationKey(spec.plugin, spec.id));
    try {
      const url = await invoke<string>("start_panel", { command: spec.command, args: spec.args ?? [], cwd, portHint: spec.port ?? null });
      assertDirectPanelLaunchContext();
      setExtensionLoading(true);
      setExtensionDock(panelExtensionFor(
        spec,
        url,
        { place: "projects", sessionId: ownerSessionId, cwd },
      ));
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setPanelBusy("");
    }
  };

  const togglePlugin = async (name: string, enabled: boolean) => {
    const c = clientRef.current;
    if (!c) return;
    const previous = pluginsRef.current;
    const optimistic = previous?.map((plugin) =>
      plugin.name === name ? { ...plugin, enabled } : plugin,
    ) ?? null;
    pluginsRef.current = optimistic;
    setPlugins(optimistic);
    if (!enabled) {
      setExtensionDockState((state) => state.tabs
        .filter((tab) => tab.type === "legacy-panel" && tab.plugin === name)
        .reduce((next, tab) => closeExtensionTab(next, tab.id), state));
    }
    if (!enabled) {
      setProjPanels((current) =>
        Object.fromEntries(
          Object.entries(current).map(([cwd, panels]) => [
            cwd,
            panels.filter((panel) => panel.plugin !== name),
          ]),
        ),
      );
    } else {
      // Enabling a capability can add a project panel; discard cached misses so the server is asked again.
      setProjPanels({});
    }
    try {
      await c.setPlugin(name, enabled);
      const [pl, sk] = await Promise.all([
        c.listPlugins(),
        c.listSkills(capabilitySkillsCwdRef.current).catch(() => null),
      ]);
      pluginsRef.current = pl.plugins;
      setPlugins(pl.plugins);
      skillsRef.current = null;
      if (sk) setSkills(sk.skills);
      if (!enabled) {
        setProjPanels((current) =>
          Object.fromEntries(
            Object.entries(current).map(([cwd, panels]) => [
              cwd,
              panels.filter((panel) => panel.plugin !== name),
            ]),
          ),
        );
      }
    } catch (error: any) {
      pluginsRef.current = previous;
      setPlugins(previous);
      setProjPanels({});
      setErr(String(error?.message ?? error));
    }
  };

  const refreshPluginInventory = async () => {
    const c = clientRef.current;
    if (!c) return;
    try {
      const result = await c.listPlugins();
      if (clientRef.current !== c) return;
      pluginsRef.current = result.plugins;
      setPlugins(result.plugins);
    } catch {
      // The Computer Use card already owns the actionable install error. Inventory refresh is secondary.
    }
  };

  const waitForDiscoveryRetirement = async () => {
    const deadline = Date.now() + 4_000;
    while (Date.now() < deadline) {
      if (!(await invoke<string | null>("read_discovery"))) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(t("restartShutdownTimeout"));
  };

  const restartBundledEngine = async () => {
    if (engineRestarting || !server) return;
    const client = clientRef.current;
    if (!client) {
      setErr(t("engineRestartReconnect"));
      return;
    }
    // Graceful shutdown is the authoritative admission check. A renderer busy flag can outlive its
    // completed turn after an event gap, but Serve refuses shutdown while it still owns real work.
    if (!client.supports("server.shutdown") && Object.values(busyRef.current).some(Boolean)) {
      setErr("");
      setEngineRestartInterlockOpen(true);
      return;
    }

    setErr("");
    setEngineRestartInterlockOpen(false);
    setEngineRestarting(true);
    plannedUpdateRestartRef.current = true;
    try {
      if (client.supports("server.shutdown")) {
        await client.shutdownServer();
      } else {
        // Engines before 0.126 cannot shut themselves down through RPC. Close the authenticated renderer
        // transport first, then let native code independently re-open the private discovery record, match
        // the pid and Hara executable path, and send the one-time legacy termination.
        clientRef.current = null;
        client.close();
        await invoke("terminate_legacy_serve", { expectedPid: server.pid });
      }
      await waitForDiscoveryRetirement();
      await startServer();
    } catch (error: any) {
      if (error?.code === SERVER_BUSY) {
        const knownBlocker = Object.entries(busyRef.current).some(([sessionId, isBusy]) => (
          isBusy && (!taskStatesRef.current[sessionId] || taskStateIsLive(taskStatesRef.current[sessionId].state))
        ));
        if (knownBlocker) {
          setErr("");
          setEngineRestartInterlockOpen(true);
        } else {
          setErr(t("engineRestartServerBusy"));
        }
      } else {
        setErr(String(error?.message ?? error).slice(0, 220));
      }
    } finally {
      plannedUpdateRestartRef.current = false;
      setEngineRestarting(false);
    }
  };

  const viewEngineBlockingTask = async (sessionId: string) => {
    setEngineRestartInterlockOpen(false);
    setErr("");
    const session = sessionsRef.current.find((candidate) => candidate.id === sessionId);
    if (session) {
      const place = sessionPlace(session);
      if (place === "auto") {
        if (openAutomations("runs")) await openReplay(session);
        return;
      }
      if (!setZone(place)) return;
    }
    await openSession(sessionId);
  };

  const stopEngineBlockingTask = async (sessionId: string) => {
    if (engineStoppingSessionId) return;
    setEngineStoppingSessionId(sessionId);
    const submitted = await stopTurn(sessionId);
    if (!submitted) {
      setEngineStoppingSessionId(null);
      setEngineRestartInterlockOpen(false);
    }
  };

  ensurePresentationWorkspaceRef.current = async () => {
    if (supportsNativePresentationWorkspace(clientRef.current)) return true;
    if (Object.values(busyRef.current).some(Boolean)) {
      await restartBundledEngine();
      return false;
    }
    setErr(locale === "zh"
      ? `正在把 Hara 引擎升级到安装包内置版本 ${BUNDLED_ENGINE_VERSION}，随后继续新建演示文稿…`
      : `Switching to bundled Hara engine ${BUNDLED_ENGINE_VERSION}, then presentation creation will continue…`);
    await restartBundledEngine();
    const ready = supportsNativePresentationWorkspace(clientRef.current);
    if (!ready) {
      setErr(locale === "zh"
        ? `演示工作台需要 Hara 引擎 ${BUNDLED_ENGINE_VERSION} 的原生右侧 Surface 与编辑能力。请在设置中重启内置引擎后重试。`
        : `Presentation Workbench needs the native surface and editing capabilities in bundled engine ${BUNDLED_ENGINE_VERSION}. Restart the bundled engine in Settings and try again.`);
    } else {
      setErr("");
    }
    return ready;
  };

  const runDesktopUpdate = async (kind: "automatic" | "check" | "download") => {
    if (!updatesAllowed || updating || updateReady) return;
    if (updateAttempt.current) {
      if (kind !== "automatic") {
        updateAttempt.current.manual = true;
        updateAttempt.current.dismissed = false;
        setUpdateNoticeVisible(true);
      }
      return;
    }
    const attempt = { manual: kind !== "automatic", dismissed: false };
    updateAttempt.current = attempt;
    const current = () => updateAttempt.current === attempt && updateAllowedRef.current;
    if (attempt.manual) setUpdateNoticeVisible(true);
    setLegacyChecking(true);
    setLegacyCheckedAt(null);
    setUpdAvail("");
    setLegacyUpdateFailure(null);
    setUpdateProgress(null);
    setUpd("");
    setUpdateTone("neutral");
    let candidate: Update | null = null;
    let downloading = false;
    try {
      candidate = await checkDesktopUpdate();
      if (!current()) return;
      setLegacyChecking(false);
      if (!candidate) {
        setUpdAvail("");
        setLegacyCheckedAt(Date.now());
        setUpdateTone("success");
        return;
      }
      setUpdAvail(candidate.version);
      if (kind !== "download") {
        if (!attempt.dismissed && (attempt.manual || !desktopUpdateIsSnoozed(candidate.version))) setUpdateNoticeVisible(true);
        return;
      }
      downloading = true;
      setUpdating(true);
      setUpd(t("downloadingUpdate") + " " + candidate.version);
      // Keep the live task engine available during the network transfer. Installation is deliberately
      // deferred to restartForUpdate, after authenticated shutdown has retired the discovery record. On
      // Windows this ordering is mandatory: a running adjacent hara.exe cannot be replaced reliably.
      let downloaded = 0;
      let total: number | undefined;
      await candidate.download((event) => {
        if (!current()) return;
        if (event.event === "Started") {
          downloaded = 0;
          total = event.data.contentLength;
          setUpdateProgress({ downloaded, ...(total ? { total } : {}) });
          return;
        }
        if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          setUpdateProgress({ downloaded, ...(total ? { total } : {}) });
          return;
        }
        if (event.event === "Finished") {
          setUpdateProgress({ downloaded: total ?? downloaded, ...(total ? { total } : {}) });
        }
      });
      if (!current()) return;
      pendingDesktopUpdateRef.current = {
        update: candidate,
        version: candidate.version,
        phase: "downloaded",
      };
      candidate = null;
      setUpdAvail("");
      setUpdateReady(true);
      setUpdateProgress(null);
      setUpd(t("restartToApply"));
      setUpdateTone("success");
    } catch (error) {
      if (!current()) return;
      setLegacyUpdateFailure(downloading ? "download" : attempt.manual ? "check" : "automatic");
      setUpdateNoticeVisible(!attempt.dismissed);
      setUpdateProgress(null);
      setUpd(desktopUpdaterErrorText(locale, error, downloading ? "download" : "check"));
      setUpdateTone("error");
    } finally {
      if (candidate) void candidate.close().catch(() => {});
      if (updateAttempt.current === attempt) {
        updateAttempt.current = null;
        setLegacyChecking(false);
        setUpdating(false);
      }
    }
  };
  const downloadDesktopUpdate = () => runDesktopUpdate("download");
  const checkLegacyDesktopUpdate = () => runDesktopUpdate("check");
  const legacyUpdate = useRef(runDesktopUpdate);
  legacyUpdate.current = runDesktopUpdate;
  useEffect(() => {
    if (updatesAllowed && !autoCheckStarted.current) {
      autoCheckStarted.current = true;
      void legacyUpdate.current("automatic");
    }
  }, [updatesAllowed]);
  useDesktopUpdateMenu(updateVersion.info, updatesAllowed && phase === "ready" && !updating && !updateReady && !collaborationOpen,
    locale === "zh" ? "zh-Hans" : "en", () => { void checkLegacyDesktopUpdate(); });

  const cleanDesktopUpdateStorage = async () => {
    if (updateStorageBusy) return;
    setUpdateStorageBusy(true);
    setUpdateStorageNotice(null);
    try {
      const status = await invoke<DesktopUpdateStorageStatus>("clean_desktop_update_storage");
      setUpdateStorage(status);
      if (!status.scanComplete || status.failedEntries > 0) {
        setUpdateStorageNotice({ tone: "warning", title: t("updateStorageCleanIncomplete") });
      } else {
        setUpdateStorageNotice({
          tone: "success",
          title: `${t("updateStorageCleaned")} · ${formatStorageBytes(status.reclaimedBytes, locale)}`,
        });
      }
    } catch {
      setUpdateStorageNotice({ tone: "error", title: t("updateStorageCleanFailed") });
    } finally {
      setUpdateStorageBusy(false);
    }
  };

  const installCommandLineHara = async () => {
    if (commandLineBusy || (commandLineHara?.current && commandLineHara.managed) || commandLineHara?.blocked || commandLineHara?.available === false) return;
    setCommandLineBusy(true);
    setCommandLineNotice("");
    try {
      const status = await invoke<CommandLineHaraStatus>("install_command_line_hara");
      setCommandLineHara(status);
      setCommandLineTone("success");
      setCommandLineNotice(`${t("cliInstallSuccess")} ${status.bundledVersion}`);
    } catch (error: any) {
      setCommandLineTone("error");
      setCommandLineNotice(String(error?.message ?? error).slice(0, 220));
    } finally {
      setCommandLineBusy(false);
    }
  };

  const restartForUpdate = async () => {
    if (!updatesAllowed || updating) return;
    if (!clientRef.current?.supports("server.shutdown") && Object.values(busy).some(Boolean)) {
      setUpdateNoticeVisible(true);
      setUpd(t("restartBusy"));
      setUpdateTone("warning");
      return;
    }
    const pendingUpdate = pendingDesktopUpdateRef.current;
    if (!pendingUpdate) {
      setUpdateNoticeVisible(true);
      setUpdateReady(false);
      setUpd(t("updateStateLost"));
      setUpdateTone("error");
      return;
    }
    setUpdating(true);
    setUpd(t("restarting"));
    setUpdateTone("neutral");
    plannedUpdateRestartRef.current = true;
    let engineRetired = false;
    try {
      await applyDesktopUpdateHandoff(pendingUpdate, {
        retireEngine: async () => {
          const client = clientRef.current;
          if (client) {
            if (client.supports("server.shutdown")) {
              await client.shutdownServer();
            } else {
              if (!server) throw new Error(t("engineRestartReconnect"));
              clientRef.current = null;
              client.close();
              await invoke("terminate_legacy_serve", { expectedPid: server.pid });
            }
          } else if (await invoke<string | null>("read_discovery")) {
            throw new Error(t("engineRestartReconnect"));
          }
          await waitForDiscoveryRetirement();
          engineRetired = true;
        },
        install: () => pendingUpdate.update.install(),
        restart: () => invoke("restart_after_update"),
      });
    } catch (error: any) {
      plannedUpdateRestartRef.current = false;
      const serverBusy = error?.code === SERVER_BUSY;
      const message = serverBusy
        ? t("restartServerBusy")
        : t("ws.updates.restartUnknown");
      setUpd(message);
      setUpdateNoticeVisible(true);
      setUpdateTone(serverBusy ? "warning" : "error");
      setUpdating(false);
      // If installation or native relaunch failed after the engine was safely retired, restore task
      // availability. A retry will retire it again but never re-install an already installed package.
      if (engineRetired) {
        await startServer().catch(() => {
          setErr(message);
          setPhase("no-server");
        });
      }
    }
  };

  const openDesktopUpdateSettings = () => {
    setSetSec("engine");
    setZone("settings");
  };

  const deferDesktopUpdate = () => {
    const version = pendingDesktopUpdateRef.current?.version || updAvail;
    if (version && !legacyChecking && updateTone !== "error") snoozeDesktopUpdate(version);
    if (updateAttempt.current) updateAttempt.current.dismissed = true;
    setUpdateNoticeVisible(false);
  };

  const flipLocale = () => {
    const next: Locale = locale === "en" ? "zh" : "en";
    saveLocale(next);
    setLocale(next);
  };

  // keep latest handlers reachable from the once-registered shortcut listener + pending-card effect
  apiRef.current = { setZone, openAutomations, openAssistant, openProject };

  // External-session actions are hooks too, so they must be declared before the
  // boot screen's early return. The selected session is safe to derive while the
  // engine is still connecting because the local list starts empty.
  const selectedExternalSession = workbenchInboxTarget?.kind === "external"
    ? externalSessions.find((session) => session.id === workbenchInboxTarget.id)
    : undefined;
  const selectExternalSessionSource = useCallback((sourceId: ExternalSessionSourceId) => {
    setExternalSessionSourceId(sourceId);
    setWorkbenchInboxTarget(null);
    setExternalTranscript(null);
    setExternalSessionActionError("");
  }, []);
  const createRuntimeExternalSession = useCallback(async (
    agentKind: ExternalRuntimeAgentKind,
    launch: ExternalRuntimeLaunchOptions,
  ) => {
    const client = clientRef.current;
    if (
      !client
      || !client.supports("external.sessions.create")
      || !client.supportsFeature("external.sessions.launch-options.v1")
    ) {
      setExternalSessionActionError(makeT(locale)("externalSessionsOldEngine"));
      return;
    }
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: makeT(locale)("externalSessionsChooseWorkspace"),
    });
    if (typeof selected !== "string" || !selected) return;
    setExternalSessionCreatingKind(agentKind);
    setExternalSessionActionError("");
    try {
      const result = await client.createExternalSession({ sourceId: "runtime", cwd: selected, agentKind, launch });
      if (clientRef.current !== client) return;
      if (!result) {
        setExternalSessionActionError(makeT(locale)("externalSessionsOldEngine"));
        return;
      }
      setExternalSessionSourceId("runtime");
      setExternalSessions((current) => [
        result.session,
        ...current.filter((candidate) => candidate.id !== result.session.id),
      ]);
      setExternalSessionActivity((current) => ({ ...current, [result.session.id]: [] }));
      setExternalTranscript(result);
      setWorkbenchInboxTarget({ kind: "external", id: result.session.id });
    } catch (error: any) {
      if (clientRef.current === client) {
        setExternalSessionActionError(String(error?.message ?? error).slice(0, 240));
      }
    } finally {
      if (clientRef.current === client) setExternalSessionCreatingKind(null);
    }
  }, [locale]);
  const readSelectedExternalTerminal = useCallback(async (): Promise<ExternalTerminalSnapshot> => {
    const client = clientRef.current;
    const session = selectedExternalSession;
    if (
      !client
      || !session
      || session.sourceId !== "runtime"
      || !client.supportsFeature("external.sessions.terminal-mirror.v1")
      || !client.supports("external.sessions.terminal.snapshot")
    ) {
      throw new Error(makeT(locale)("externalSessionsTerminalUnavailable"));
    }
    try {
      const snapshot = await client.terminalSnapshot(session.id);
      if (clientRef.current === client) {
        setExternalSessions((current) => current.map((candidate) => (
          candidate.id === snapshot.sessionId
            ? { ...candidate, state: snapshot.state, updatedAt: snapshot.updatedAt }
            : candidate
        )));
      }
      return snapshot;
    } catch (error) {
      if (clientRef.current === client) {
        setExternalSessions((current) => current.map((candidate) => (
          candidate.id === session.id ? { ...candidate, state: "error" } : candidate
        )));
      }
      throw error;
    }
  }, [locale, selectedExternalSession]);
  const attachSelectedExternalTerminal = useCallback(async (
    mode: ExternalTerminalStreamMode,
    takeover: boolean,
    cols: number,
    rows: number,
  ): Promise<ExternalTerminalStreamConnection> => {
    const client = clientRef.current;
    const session = selectedExternalSession;
    if (
      !client
      || !session
      || session.sourceId !== "runtime"
      || !client.supportsFeature("external.sessions.terminal-stream.v2")
      || !client.supports("external.sessions.terminal.attach")
    ) {
      throw new Error(makeT(locale)("externalSessionsTerminalUnavailable"));
    }
    return await client.attachTerminal(session.id, { mode, takeover, cols, rows });
  }, [locale, selectedExternalSession]);
  const sendSelectedExternalTerminalRawInput = useCallback(async (streamId: string, text: string): Promise<void> => {
    const client = clientRef.current;
    if (!client || !client.supports("external.sessions.terminal.raw-input")) {
      throw new Error(makeT(locale)("externalSessionsTerminalUnavailable"));
    }
    await client.terminalRawInput(streamId, text);
  }, [locale]);
  const resizeSelectedExternalTerminal = useCallback(async (streamId: string, cols: number, rows: number): Promise<void> => {
    const client = clientRef.current;
    if (!client || !client.supports("external.sessions.terminal.resize")) {
      throw new Error(makeT(locale)("externalSessionsTerminalUnavailable"));
    }
    await client.terminalResize(streamId, cols, rows);
  }, [locale]);
  const scrollSelectedExternalTerminal = useCallback(async (
    streamId: string,
    direction: "up" | "down",
    lines: number,
  ): Promise<void> => {
    const client = clientRef.current;
    if (!client || !client.supports("external.sessions.terminal.scroll")) {
      throw new Error(makeT(locale)("externalSessionsTerminalUnavailable"));
    }
    await client.terminalScroll(streamId, direction, lines);
  }, [locale]);
  const releaseSelectedExternalTerminal = useCallback(async (
    streamId: string,
    discardPendingInput = false,
  ): Promise<void> => {
    const client = clientRef.current;
    if (!client || !client.supports("external.sessions.terminal.release")) return;
    await client.releaseTerminal(streamId, discardPendingInput);
  }, []);
  const acknowledgeSelectedExternalTerminalHandoff = useCallback(async (
    streamId: string,
    handoffId: string,
  ): Promise<void> => {
    const client = clientRef.current;
    if (!client || !client.supports("external.sessions.terminal.handoff-ready")) {
      throw new Error(makeT(locale)("externalSessionsOldEngine"));
    }
    await client.readyTerminalHandoff(streamId, handoffId);
  }, [locale]);
  const subscribeSelectedExternalTerminal = useCallback((listener: (event: ExternalTerminalEvent) => void): (() => void) => (
    clientRef.current?.onTerminalEvent(listener) ?? (() => {})
  ), []);
  const resumeSelectedExternalSession = useCallback(async () => {
    const client = clientRef.current;
    const session = selectedExternalSession;
    if (!client || !session || !client.supports("external.sessions.resume")) {
      setExternalSessionActionError(makeT(locale)("externalSessionsOldEngine"));
      return;
    }
    setExternalSessionActions((current) => ({ ...current, [session.id]: "resume" }));
    setExternalSessionActionErrors((current) => ({ ...current, [session.id]: "" }));
    try {
      const result = await client.resumeExternalSession(session.id);
      if (clientRef.current !== client) return;
      if (!result) {
        setExternalSessionActionErrors((current) => ({ ...current, [session.id]: makeT(locale)("externalSessionsOldEngine") }));
        return;
      }
      setExternalSessions((current) => current.map((candidate) => (
        candidate.id === result.session.id ? result.session : candidate
      )));
      setExternalSessionActivity((current) => ({ ...current, [result.session.id]: [] }));
      setExternalTranscript(result);
    } catch (error: any) {
      if (clientRef.current === client) {
        setExternalSessionActionErrors((current) => ({ ...current, [session.id]: String(error?.message ?? error).slice(0, 240) }));
      }
    } finally {
      if (clientRef.current === client) {
        setExternalSessionActions((current) => {
          const next = { ...current };
          delete next[session.id];
          return next;
        });
      }
    }
  }, [locale, selectedExternalSession]);
  const submitSelectedExternalSession = useCallback(async (text: string) => {
    const client = clientRef.current;
    const session = selectedExternalSession;
    if (!client || !session || !externalTranscript || externalTranscript.readOnly || !client.supports("external.sessions.submit")) {
      const message = makeT(locale)("externalSessionsResumeFirstBody");
      if (session) setExternalSessionActionErrors((current) => ({ ...current, [session.id]: message }));
      else setExternalSessionActionError(message);
      throw new Error(message);
    }
    setExternalSessionActions((current) => ({ ...current, [session.id]: "turn" }));
    setExternalSessionActionErrors((current) => ({ ...current, [session.id]: "" }));
    setExternalSessionActivity((current) => ({
      ...current,
      [session.id]: [{ id: `external-user:${Date.now()}`, kind: "user", text }],
    }));
    let commandId: string | undefined;
    try {
      commandId = await beginExternalCommand(
        client,
        "external.sessions.submit",
        session.id,
        text,
      );
      const result = await client.submitExternalSession(session.id, text, commandId);
      externalCommandRetriesRef.current?.settle(commandId);
      if (clientRef.current !== client) return;
      if (result.error) setExternalSessionActionErrors((current) => ({ ...current, [session.id]: result.error ?? "" }));
      refreshExternalTranscriptRef.current(result.sessionId);
    } catch (error: any) {
      if (!externalCommandOutcomeUnknown(client, error)) {
        externalCommandRetriesRef.current?.settle(commandId);
      }
      if (clientRef.current === client) {
        setExternalSessionActionErrors((current) => ({ ...current, [session.id]: String(error?.message ?? error).slice(0, 240) }));
      }
      throw error;
    } finally {
      if (clientRef.current === client) {
        setExternalSessionActions((current) => {
          const next = { ...current };
          delete next[session.id];
          return next;
        });
      }
    }
  }, [beginExternalCommand, externalTranscript, locale, selectedExternalSession]);
  const steerSelectedExternalSession = useCallback(async (text: string) => {
    const client = clientRef.current;
    const session = selectedExternalSession;
    const source = externalSources?.find((candidate) => candidate.id === session?.sourceId);
    if (!client || !session || source?.capabilities.steer !== true || !client.supports("external.sessions.steer")) {
      const message = makeT(locale)("externalSessionsSteerUnavailable");
      if (session) setExternalSessionActionErrors((current) => ({ ...current, [session.id]: message }));
      else setExternalSessionActionError(message);
      throw new Error(message);
    }
    setExternalSessionActionErrors((current) => ({ ...current, [session.id]: "" }));
    setExternalSessionActivity((current) => ({
      ...current,
      [session.id]: [
        ...(current[session.id] ?? []),
        { id: `external-user:${Date.now()}:${++externalActivitySequenceRef.current}`, kind: "user", text },
      ],
    }));
    const expectedTurnId = externalActiveTurnsRef.current[session.id];
    let commandId: string | undefined;
    try {
      commandId = await beginExternalCommand(
        client,
        "external.sessions.steer",
        session.id,
        JSON.stringify({ text, expectedTurnId: expectedTurnId ?? null }),
      );
      await client.steerExternalSession(session.id, text, { expectedTurnId, commandId });
      externalCommandRetriesRef.current?.settle(commandId);
    } catch (error: any) {
      if (!externalCommandOutcomeUnknown(client, error)) {
        externalCommandRetriesRef.current?.settle(commandId);
      }
      if (clientRef.current === client) {
        setExternalSessionActionErrors((current) => ({ ...current, [session.id]: String(error?.message ?? error).slice(0, 240) }));
      }
      throw error;
    }
  }, [beginExternalCommand, externalSources, locale, selectedExternalSession]);
  const interruptSelectedExternalSession = useCallback(async () => {
    const client = clientRef.current;
    const session = selectedExternalSession;
    if (!client || !session || !client.supports("external.sessions.interrupt")) return;
    setExternalSessionActions((current) => ({ ...current, [session.id]: "interrupt" }));
    setExternalSessionActionErrors((current) => ({ ...current, [session.id]: "" }));
    const expectedTurnId = externalActiveTurnsRef.current[session.id];
    let commandId: string | undefined;
    try {
      commandId = await beginExternalCommand(
        client,
        "external.sessions.interrupt",
        session.id,
        expectedTurnId ?? "no-active-turn",
      );
      await client.interruptExternalSession(session.id, { expectedTurnId, commandId });
      externalCommandRetriesRef.current?.settle(commandId);
      if (clientRef.current === client) refreshExternalTranscriptRef.current(session.id);
    } catch (error: any) {
      if (!externalCommandOutcomeUnknown(client, error)) {
        externalCommandRetriesRef.current?.settle(commandId);
      }
      if (clientRef.current === client) {
        setExternalSessionActionErrors((current) => ({ ...current, [session.id]: String(error?.message ?? error).slice(0, 240) }));
        setExternalSessionActions((current) => ({ ...current, [session.id]: "turn" }));
      }
    }
  }, [beginExternalCommand, selectedExternalSession]);
  const removeSelectedExternalSession = useCallback(async () => {
    const client = clientRef.current;
    const session = selectedExternalSession;
    if (
      !client
      || !session
      || session.sourceId !== "runtime"
      || !client.supportsFeature("external.sessions.runtime-remove.v1")
      || !client.supports("external.sessions.remove")
    ) return;
    if (!window.confirm([
      `${makeT(locale)("externalSessionsRemoveConfirm")} “${session.title}”?`,
      makeT(locale)("externalSessionsRemoveWarning"),
    ].join("\n\n"))) return;
    setExternalSessionActions((current) => ({ ...current, [session.id]: "remove" }));
    setExternalSessionActionErrors((current) => ({ ...current, [session.id]: "" }));
    try {
      await client.removeExternalSession(session.id);
      if (clientRef.current !== client) return;
      setExternalSessions((current) => current.filter((candidate) => candidate.id !== session.id));
      setExternalTranscript((current) => current?.session.id === session.id ? null : current);
      setExternalSessionActivity((current) => {
        const next = { ...current };
        delete next[session.id];
        return next;
      });
      setExternalSessionApprovals((current) => {
        const next = { ...current };
        delete next[session.id];
        return next;
      });
      setWorkbenchInboxTarget(null);
      refreshExternalSessions();
    } catch (error: any) {
      if (clientRef.current === client) {
        setExternalSessionActionErrors((current) => ({ ...current, [session.id]: String(error?.message ?? error).slice(0, 240) }));
      }
    } finally {
      if (clientRef.current === client) {
        setExternalSessionActions((current) => {
          const next = { ...current };
          delete next[session.id];
          return next;
        });
      }
    }
  }, [locale, refreshExternalSessions, selectedExternalSession]);
  const answerExternalSessionApproval = useCallback(async (verdict: "deny" | "allow" | "always") => {
    const client = clientRef.current;
    const sessionId = selectedExternalSession?.id;
    const approval = sessionId ? externalSessionApprovals[sessionId] : undefined;
    if (!client || !approval) return;
    try {
      await client.approvalReply(approval.approvalId, verdict !== "deny", verdict === "always");
      if (clientRef.current === client) {
        setExternalSessionApprovals((current) => {
          if (!sessionId || current[sessionId]?.approvalId !== approval.approvalId) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
      }
    } catch (error: any) {
      if (clientRef.current === client && sessionId) {
        setExternalSessionActionErrors((current) => ({ ...current, [sessionId]: String(error?.message ?? error).slice(0, 240) }));
      }
    }
  }, [externalSessionApprovals, selectedExternalSession?.id]);
  const answerExternalQuestion = useCallback(async (reply: ExternalUserQuestionReply) => {
    const client = clientRef.current;
    const switchGeneration = spaceSwitchRequestRef.current;
    const entry = externalQuestionsRef.current[reply.questionId];
    if (!client?.connected || !supportsExternalUserQuestions(client)
      || !entry || !externalInteractionReplyAllowed(entry.request, {
        activeSessionId: activeRef.current, selectedExternalSessionId: selectedExternalSession?.id,
        personal: spaceDirectoryRef.current?.activeId === "personal",
        readOnly: !!(activeRef.current && readOnlySessionsRef.current[activeRef.current]),
      }) || (entry.request.interactionKind === "agent" ? !supportsAgentDelegatedInteractions(client)
        : entry.request.parentSessionId !== undefined && !supportsExternalDelegatedInteractions(client))
      || entry.request.sessionId !== reply.sessionId || entry.request.turnId !== reply.turnId
      || !externalQuestionPending(entry)) {
      throw new Error("This question is no longer available in the current session.");
    }
    if (entry.request.interactionKind === "agent") await client.replyAgentQuestion(reply);
    else await client.replyExternalQuestion(reply);
    if (clientRef.current === client && spaceSwitchRequestRef.current === switchGeneration) {
      setExternalQuestions((current) => current[reply.questionId] ? resolveExternalQuestion(current, {
        ...reply, outcome: reply.cancelled ? "cancelled" : "answered",
      }) : current);
    }
  }, [selectedExternalSession?.id]);
  const answerDelegatedApproval = useCallback(async (reply: ExternalDelegatedApprovalReply) => {
    const client = clientRef.current;
    const generation = spaceSwitchRequestRef.current;
    const entry = delegatedApprovalsRef.current[reply.approvalId];
    if (!client?.connected || !entry || (entry.request.interactionKind === "agent"
      ? !supportsAgentDelegatedInteractions(client) : !supportsExternalDelegatedInteractions(client)) || entry.outcome
      || !readableDelegatedApproval(entry.request) || Date.parse(entry.request.expiresAt) <= Date.now()
      || entry.request.sessionId !== reply.sessionId || entry.request.turnId !== reply.turnId
      || !externalInteractionReplyAllowed(entry.request, { activeSessionId: activeRef.current,
        personal: spaceDirectoryRef.current?.activeId === "personal", readOnly: !!(activeRef.current && readOnlySessionsRef.current[activeRef.current]),
      })) throw new Error("This execution approval is no longer available in the current conversation.");
    await delegatedApprovalSubmissionRef.current!.submit(entry.request, reply.allow, async (boundReply) => {
      if (entry.request.interactionKind === "agent") await client.replyAgentApproval(boundReply);
      else await client.replyExternalApproval(boundReply);
    });
    if (clientRef.current === client && generation === spaceSwitchRequestRef.current) {
      setDelegatedApprovals((current) => resolveDelegatedApproval(current, { ...reply, outcome: "answered" }));
    }
  }, []);

  // Keep the transcript projection stable while typing in the composer. The wrappers read the latest
  // session actions without giving the large timeline new callback identities on every keystroke.
  const timelineActionsRef = useRef({ rewindHere, answer, submitSessionText, active, locale });
  timelineActionsRef.current = { rewindHere, answer, submitSessionText, active, locale };
  const timelineRewind = useCallback((index: number) => {
    void timelineActionsRef.current.rewindHere(index);
  }, []);
  const timelineApproval = useCallback(async (approvalId: string, verdict: ApprovalVerdict, commandId?: string, expectedSessionId?: string): Promise<void> => {
    const { active: sessionId, answer: reply } = timelineActionsRef.current;
    if (!sessionId || (expectedSessionId && expectedSessionId !== sessionId)) throw new Error("The approval conversation is no longer active.");
    try {
      await reply(sessionId, approvalId, verdict, commandId);
    } catch (error) {
      setErr(String(error instanceof Error ? error.message : error));
      throw error;
    }
  }, []);
  const revokeCurrentTaskApproval = useCallback(async (sessionId: string, commandId: string) => {
    const client = clientRef.current;
    const generation = spaceSwitchRequestRef.current;
    const state = taskApprovalStateForSession(taskApprovalStatesRef.current, sessionId, supportsTaskApprovals(client));
    if (!client?.connected || activeRef.current !== sessionId || readOnlySessionsRef.current[sessionId] || !state?.canRevoke) {
      throw new Error("The task permission is not available in the current session.");
    }
    const submittedRevision = taskApprovalRevisionClock.capture(sessionId);
    const result = await client.revokeTaskApproval(sessionId, commandId);
    if (!validTaskApprovalState(result.taskApprovalState) || result.taskApprovalState.active !== false) throw new Error("Task permission revocation was not confirmed.");
    if (clientRef.current === client && generation === spaceSwitchRequestRef.current) {
      setTaskApprovalStates((current) => projectTaskApprovalReceipt(current, sessionId, result.taskApprovalState,
        submittedRevision, taskApprovalRevisionClock.current(sessionId)));
    }
  }, [taskApprovalRevisionClock]);
  const timelineContinue = useCallback((requestedInstruction?: string) => {
    const { active: sessionId, locale: currentLocale, submitSessionText: submit } = timelineActionsRef.current;
    if (!sessionId) return;
    const instruction = requestedInstruction || (currentLocale === "zh"
      ? "/continue 我已完成重新登录。先检查受阻的认证能力；确认恢复后再从原检查点继续，仍未恢复则保持暂停。"
      : "/continue I signed in again. Check the blocked authentication capability first; resume from the saved checkpoint only if it recovered, otherwise remain paused.");
    void submit(sessionId, instruction).catch((error) => setErr(String(error?.message ?? error)));
  }, []);
  const timelineDecision = useCallback(async (option: string): Promise<void> => {
    const { active: sessionId, submitSessionText: submit } = timelineActionsRef.current;
    if (!sessionId) return;
    try {
      await submit(sessionId, option);
    } catch (error: any) {
      setErr(String(error?.message ?? error));
      throw error;
    }
  }, []);
  const activeSession = sessions.find((session) => session.id === active);
  const activeSpaceId = spaceDirectory?.activeId
    ?? (activeSession ? sessionSpaceId(activeSession, null) : "personal");
  const delegatedInteractionSupported = supportsExternalDelegatedInteractions(clientRef.current)
    || supportsAgentDelegatedInteractions(clientRef.current);
  const delegatedInteractionSurface = useMemo(() => delegatedInteractionSupported ? <DelegatedInteractionCards
    activeSessionId={active} personal={activeSpaceId === "personal"} locale={locale}
    disabled={!clientRef.current?.connected || !!(active && readOnlySessions[active])}
    questions={Object.values(externalQuestions)} approvals={Object.values(delegatedApprovals)}
    onQuestionReply={answerExternalQuestion} onApprovalReply={answerDelegatedApproval}
  /> : null, [delegatedInteractionSupported, active, activeSpaceId, locale, phase, readOnlySessions,
    externalQuestions, delegatedApprovals, answerExternalQuestion, answerDelegatedApproval]);

  const legacyResultTitle = legacyChecking ? t("ws.updates.checking")
    : legacyCheckedAt != null ? t("ws.updates.latest")
    : legacyUpdateFailure === "automatic" ? t("ws.updates.autoFailed")
    : legacyUpdateFailure === "check" ? t("ws.updates.failed")
    : legacyUpdateFailure === "download" ? t("ws.updates.downloadFailed") : "";
  const legacyResultDetail = legacyChecking ? t("ws.updates.checkNote")
    : legacyCheckedAt != null ? t("ws.updates.checkedVersion", {
      version: desktopVersion, time: new Date(legacyCheckedAt).toLocaleString(locale === "zh" ? "zh-Hans" : "en"),
    }) : legacyUpdateFailure ? upd : "";
  const legacyCheckFeedback = legacyResultTitle ? <div role={updateTone === "error" ? "alert" : "status"}>
    <strong>{legacyResultTitle}</strong><p>{legacyResultDetail}</p>
  </div> : null;

  // ── boot / error screen ────────────────────────────────────────────────────
  if (phase !== "ready") {
    return (
      <div className="center">
        <HaraLogo size={72} className="bootmark" />
        <div className="brand big">
          <span className="wordmark">Hara</span>
        </div>
        <div className="herotag dim">{t("heroTag")}</div>
        {phase === "boot" || phase === "connecting" ? (
          <div className="dim">{phase === "connecting" ? t("starting") : t("connecting")}</div>
        ) : (
          <>
            <div className="cards">
              <div className="card">
                <div className="card-t"><IconChat size={17} />{t("cardChatTitle")}</div>
                <div className="card-b dim">{t("cardChatBody")}</div>
                <button
                  onClick={() => {
                    pendingRef.current = "assistant";
                    void startServer();
                  }}
                >
                  {t("cardChatBtn")}
                </button>
              </div>
              <div className="card">
                <div className="card-t"><IconFolder size={17} />{t("cardProjTitle")}</div>
                <div className="card-b dim">{t("cardProjBody")}</div>
                <button
                  className="ghost"
                  onClick={() => {
                    pendingRef.current = "project";
                    void startServer();
                  }}
                >
                  {t("cardProjBtn")}
                </button>
              </div>
            </div>
            {err && (
              <details className="errbox">
                <summary className="dim">{t("showDetails")}</summary>
                <div className="err">{err}</div>
              </details>
            )}
            <button className="linky" onClick={() => void connect()}>
              {t("retry")}
            </button>
          </>
        )}
        {legacyCheckFeedback}
        {updatesAllowed && legacyUpdateFailure ? <button type="button" onClick={() => void checkLegacyDesktopUpdate()}>{t("updateRetry")}</button> : null}
      </div>
    );
  }

  const hit = (text: string): boolean => !q || text.toLowerCase().includes(q.toLowerCase());
  const engineVersionState = classifyEngineVersion(server?.version ?? "", BUNDLED_ENGINE_VERSION);
  const engineVersionNeedsAttention =
    engineVersionState === "older" || engineVersionState === "incompatible";
  const activeAgentDismissed = Boolean(
    activeSession?.agentRef
    && agentCatalog?.dismissedAgentRefs?.includes(activeSession.agentRef),
  );
  const activeDraftCanSend = activeDraftContentCanSend && !activeAgentDismissed;
  const activeSpace = spaceDirectory?.spaces.find((space) => space.id === activeSpaceId);
  const engineBlockingTasks = collectEngineBlockingTasks(
    busy,
    sessions,
    taskStates,
    spaceDirectory,
    {
      personalSpace: t("engineTaskPersonalSpace"),
      conversation: t("engineTaskConversation"),
      project: t("engineTaskProject"),
      automation: t("engineTaskAutomation"),
      unknownTask: t("engineTaskUnknown"),
      running: t("taskRunning"),
      waiting: t("taskWaiting"),
      stopping: t("engineTaskStopping"),
    },
    active,
  );
  const companyPersonalConnectionsAllowed = activeSpaceId !== "personal"
    && activeSpace?.personalModelConnections === "allowed";
  const companyPersonalConnectionsBlocked = activeSpaceId !== "personal"
    && !companyPersonalConnectionsAllowed;
  const spaceSessions = sessions.filter((session) => sessionSpaceId(session, spaceDirectory) === activeSpaceId);
  const scopedProjectListState = projectListState.spaceId === activeSpaceId
    ? projectListState
    : { spaceId: activeSpaceId, opened: [], hidden: [] };
  const allProjectGroups = projectGroups(spaceSessions, scopedProjectListState)
    .map(([cwd, list]): [string, SessionInfo[]] => [cwd, list.filter(isWorkbenchConversation)]);
  const visibleProjectGroups = allProjectGroups
    .map(([cwd, list]): [string, SessionInfo[]] => [cwd, hit(cwd) ? list : list.filter((s) => hit(s.title))])
    .filter(([cwd, list]) => hit(cwd) || list.length > 0);
  const searchBox = (
    <input id="haraSearch" className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} spellCheck={false} />
  );
  const fallbackMainAgent: AgentInfo = {
    ref: "main",
    name: "Hara",
    description: locale === "zh" ? "Hara 主 Agent" : "Main Hara Agent",
    identity: {
      version: 1,
      displayName: "Hara",
      title: locale === "zh" ? "主理 Agent" : "Main Agent",
      bio: locale === "zh"
        ? "统筹团队、接住对话，并把需求推进为可验证的工作结果。"
        : "Coordinates the team, owns the conversation, and turns requests into verified work.",
      traits: locale === "zh" ? ["直接", "主动", "重证据"] : ["direct", "resourceful", "evidence-led"],
      emoji: "✦",
      theme: "warm editorial studio",
      accent: "#ff695f",
      character: "orchestrator",
      source: "hara",
    },
    home: activeSession?.cwd ?? server?.cwd ?? "",
    scope: "main",
    spaceId: activeSpaceId,
    owner: activeSpaceId === "personal" ? "personal" : "organization",
    systemRole: "root_orchestrator",
    coordination: {
      runtimes: activeSpaceId === "personal" ? ["hara", "codex", "claude"] : ["hara"],
      durableRuntimeSessions: true,
    },
    allowedActions: [],
  };
  const availableAgents = canonicalAgentRoster(
    agentCatalog?.agents.filter((agent) => agent.spaceId === activeSpaceId) ?? [],
    fallbackMainAgent,
  );
  const visibleHiredAgentCount = hiredAgentCount(availableAgents);
  const activeAgent = availableAgents.find((agent) => agent.ref === mainAgentRef(activeSession?.agentRef));
  const hiredBlueprintIds = availableAgents.flatMap((agent) => agent.blueprint?.id ? [agent.blueprint.id] : []);
  const profileAgent = profileAgentRef
    ? availableAgents.find((agent) => agent.ref === profileAgentRef)
    : undefined;
  const detailsAgent = detailsAgentRef
    ? availableAgents.find((agent) => agent.ref === detailsAgentRef)
    : undefined;
  const visibleAgentInboxEntries = agentInboxEntries(availableAgents, spaceSessions, q);
  const visibleExternalInboxSessions = visibleExternalSessions(externalSessions, q);
  const visibleDeliverables = artifacts && artifacts !== "old-server"
    ? artifacts.artifacts.filter((artifact) => {
        const needle = q.trim().toLowerCase();
        return !needle || [
          artifact.title,
          artifact.kind,
          artifact.extension,
        ].join(" ").toLowerCase().includes(needle);
      })
    : [];
  const selectedInboxAgent = workbenchInboxTarget?.kind === "agent"
    ? availableAgents.find((agent) => agent.ref === workbenchInboxTarget.id)
    : undefined;
  const selectedInboxProject = workbenchInboxTarget?.kind === "project"
    ? allProjectGroups.find(([cwd]) => cwd === workbenchInboxTarget.id)
    : undefined;
  const selectedInboxSessions = sortInboxSessions(filterInboxSessions(
    selectedInboxAgent
      ? inboxSessionsForAgent(spaceSessions, selectedInboxAgent.ref)
      : selectedInboxProject?.[1] ?? [],
    q,
  ), pins);
  const selectedInboxSessionTotal = selectedInboxAgent
    ? inboxSessionsForAgent(spaceSessions, selectedInboxAgent.ref).length
    : selectedInboxProject?.[1].length ?? 0;
  const externalSourceStateLabel = (state: ExternalSessionSourceInfo["state"]): string => ({
    ready: t("externalSourceReady"),
    adapter_required: t("externalSourceAdapterRequired"),
    not_installed: t("externalSourceNotInstalled"),
    error: t("externalSourceError"),
  })[state];
  const externalSessionStateLabel = (state: ExternalSessionInfo["state"]): string => ({
    stored: t("externalStateStored"),
    idle: t("externalStateIdle"),
    working: t("externalStateWorking"),
    waiting: t("externalStateWaiting"),
    error: t("externalStateError"),
    unknown: t("externalStateUnknown"),
  })[state];
  const activeApproval: ApprovalMode = (activeSession?.approval ?? defaultApproval) || "auto-edit";
  const activeComposerWorkObject = active ? visibleSessionWorkObject(active) : null;
  const items = active ? (transcripts[active] ?? []) : [];
  const taskApprovalSupported = supportsTaskApprovals(clientRef.current);
  const activeTaskApproval = taskApprovalStateForSession(taskApprovalStates, active, taskApprovalSupported);
  const parentInteractionPending = delegatedInteractionSupported && [
    ...Object.values(externalQuestions), ...Object.values(delegatedApprovals),
  ].some((entry) => externalInteractionInConversation(entry.request, active, activeSpaceId === "personal")
    && !entry.outcome && Date.parse(entry.request.expiresAt) > interactionClock);
  const pendingApprovalVisible = parentInteractionPending || approvalDockMode("maximized", items, approvalClock) === "docked";
  const taskApprovalStatusSurface = active && activeTaskApproval ? (
    <TaskApprovalStatus key={`${active}:${activeTaskApproval.expiresAt}:${activeTaskApproval.toolFamilies.join(",")}`}
      state={readOnlySessions[active] ? { ...activeTaskApproval, canRevoke: false } : activeTaskApproval}
      sessionId={active} locale={locale} onRevoke={revokeCurrentTaskApproval} />
  ) : null;
  const modelEntries = [...new Set([
    ...(activeSession && activeModelInfo?.currentAvailable !== false ? [activeSession.model] : []),
    ...(activeStagedModelChange ? [activeStagedModelChange.model] : []),
    ...(activeModelInfo?.models ?? []),
  ])].map((modelId): ModelCatalogEntry => {
    const entry = activeModelInfo?.entries?.find((candidate) => candidate.id === modelId);
    if (entry) return entry;
    return {
      id: modelId,
      providerId: server?.provider ?? "",
      effortLevels: modelId === activeModelInfo?.current ? activeModelInfo.effortLevels : [],
      ...(modelId === activeModelInfo?.current && activeModelInfo.attachmentCapabilities
        ? { attachmentCapabilities: activeModelInfo.attachmentCapabilities }
        : {}),
    };
  });
  const displayedModel = activeStagedModelChange?.model ?? activeSession?.model ?? "";
  const displayedEffort = activeStagedModelChange?.effort ?? (active ? sessEffort[active] ?? "" : "");
  const activeHistoryHasNativeImages = conversationHasNativeImages(activeTimeline ?? []);
  const visibleModelEntries = activeReadOnlySession || modelConnectionPickerMode
    ? []
    : modelEntries.filter((entry) =>
        !modelSearch.trim()
        || `${entry.id} ${entry.providerId}`.toLowerCase().includes(modelSearch.trim().toLowerCase()),
      );
  const currentSessionProfileId = activeModelInfo?.profileId ?? activeSession?.profileId;
  const currentPersonalConnection = providerRoutes?.connections?.find(
    (connection) => connection.id === currentSessionProfileId,
  );
  const currentOrganizationConnection = organizationRoutes?.connections.find(
    (connection) => connection.id === currentSessionProfileId,
  );
  const currentRouteIsPersonal = currentSessionProfileId === "personal" || !!currentPersonalConnection;
  const currentRouteLabel = currentPersonalConnection?.label
    ?? currentOrganizationConnection?.label
    ?? (currentSessionProfileId === "personal"
      ? (locale === "zh" ? "个人" : "Personal")
      : currentSessionProfileId ?? (locale === "zh" ? "当前连接" : "Current route"));
  const currentRouteBadgeLabel = activeSpaceId !== "personal" && currentRouteIsPersonal
    ? (locale === "zh" ? "公司数据 · 个人计费" : "Company data · Personal billing")
    : currentRouteLabel;
  const newSessionOrganizationRoute = organizationRoutes?.connections.find(
    (connection) => connection.active
      && connection.id !== currentSessionProfileId
      && organizationConnectionSpaceId(connection) === activeSpaceId,
  );
  const newSessionPersonalRoute = providerRoutes?.connections?.find(
    (connection) => activeSpaceId === "personal"
      && connection.active
      && connection.id !== currentSessionProfileId,
  );
  const newSessionDefaultRoute = newSessionOrganizationRoute
    ? { kind: "organization" as const, label: newSessionOrganizationRoute.label }
    : newSessionPersonalRoute
      ? { kind: "personal" as const, label: newSessionPersonalRoute.label }
      : null;
  const modelRouteQuery = modelSearch.trim().toLowerCase();
  const visiblePersonalConnectionRoutes = (
    activeSpaceId === "personal" || companyPersonalConnectionsAllowed
      ? providerRoutes?.connections ?? []
      : []
  )
    .filter((connection) => (
      activeReadOnlySession || connection.id !== currentSessionProfileId
    ) && connection.authenticated)
    .filter((connection) => !modelRouteQuery
      || [connection.label, connection.id, connection.provider, connection.model, connection.baseURL ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(modelRouteQuery));
  const visibleOrganizationModelRoutes = (organizationRoutes?.connections ?? [])
    .filter((connection) => organizationConnectionSpaceId(connection) === activeSpaceId)
    .filter((connection) => activeReadOnlySession || connection.id !== currentSessionProfileId)
    .filter((connection) => ["valid", "permanent", "expiring", "legacy"].includes(connection.accessState))
    .map((connection) => {
      const allModels = [...new Set(
        connection.availableModels?.length
          ? connection.availableModels
          : connection.model ? [connection.model] : [],
      )];
      const connectionMatches = !modelRouteQuery
        || `${connection.label} ${connection.id} ${connection.gatewayHost}`.toLowerCase().includes(modelRouteQuery);
      const models = connectionMatches
        ? allModels
        : allModels.filter((model) => model.toLowerCase().includes(modelRouteQuery));
      return { connection, models };
    })
    .filter((route) => route.models.length > 0);

  const commitRename = async () => {
    const c = clientRef.current;
    if (!editingId || !c || !editTitle.trim()) {
      setEditingId(null);
      return;
    }
    try {
      await c.renameSession(editingId, editTitle.trim());
      await refreshSessions();
      setEditingId(null);
    } catch (error: any) {
      setErr(locale === "zh"
        ? `重命名失败：${String(error?.message ?? error).slice(0, 180)}`
        : `Rename failed: ${String(error?.message ?? error).slice(0, 180)}`);
    }
  };
  const archiveIt = async (id: string) => {
    const c = clientRef.current;
    if (!c) return;
    await c.archiveSession(id, true).catch(() => {});
    clearActiveSession(id);
    delete activeTurnsRef.current[id];
    clearStagedModelChange(id);
    setTaskStates((states) => {
      const { [id]: _gone, ...rest } = states;
      taskStatesRef.current = rest;
      return rest;
    });
    await refreshSessions();
  };
  const deleteIt = async (id: string) => {
    const c = clientRef.current;
    if (!c || !window.confirm(t("deleteConfirm"))) return;
    try {
      await c.deleteSession(id);
      attachedSessionsRef.current.delete(id);
      clearActiveSession(id);
      delete activeTurnsRef.current[id];
      clearStagedModelChange(id);
      setSessionReadOnly(id, null);
      setTaskStates((states) => {
        const { [id]: _goneTask, ...rest } = states;
        taskStatesRef.current = rest;
        return rest;
      });
      setTranscripts(({ [id]: _gone, ...rest }) => rest);
      await refreshSessions();
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
  };
  /** The replay's escape hatch: fork the automated run into an interactive session and jump there. */
  const continueManually = async () => {
    const c = clientRef.current;
    if (autoForkingRef.current || !c || !autoReplay || (spaceDirectoryRef.current?.activeId ?? "personal") !== "personal"
      || !(zoneRef.current === "auto"
        || (zoneRef.current === "settings" && settingsSectionRef.current === "automations"))) return;
    const home = isAssistantCwd(autoReplay.cwd);
    const requestId = ++sessionOpenRequestRef.current;
    autoForkingRef.current = true;
    setAutoForking(true);
    try {
      const r = await c.forkSession(autoReplay.id);
      if (clientRef.current !== c || requestId !== sessionOpenRequestRef.current
        || (spaceDirectoryRef.current?.activeId ?? "personal") !== "personal") return;
      attachedSessionsRef.current.add(r.sessionId);
      setTranscripts((tr) => ({
        ...tr,
        [r.sessionId]: r.history.map((m): ConversationItem =>
          m.role === "user"
            ? { kind: "user", text: displayHistoryText(m.text) }
            : { kind: "text", text: m.text },
        ),
      }));
      rememberSession(r.sessionId, { cwd: autoReplay.cwd, source: "interactive" });
      await refreshSessions();
      if (requestId === sessionOpenRequestRef.current
        && (zoneRef.current === "auto"
          || (zoneRef.current === "settings" && settingsSectionRef.current === "automations"))) {
        setZone(home ? "chat" : "projects");
      }
    } catch (e: any) {
      if (clientRef.current === c && requestId === sessionOpenRequestRef.current
        && (spaceDirectoryRef.current?.activeId ?? "personal") === "personal") {
        setErr(String(e?.message ?? e));
      }
    } finally {
      autoForkingRef.current = false;
      setAutoForking(false);
    }
  };

  const forkIt = async (id: string) => {
    const c = clientRef.current;
    if (!c) return;
    const source = sessionsRef.current.find((session) => session.id === id);
    const sourcePlace = source ? sessionPlace(source) : null;
    if (sourcePlace === "chat" || sourcePlace === "projects") {
      const switchingContext = sourcePlace !== zoneRef.current;
      if (switchingContext) {
        if (!setZone(sourcePlace)) return;
      } else if (!discardCurrentExtensionDraft()) return;
    } else if (!discardCurrentExtensionDraft()) return;
    const requestId = ++sessionOpenRequestRef.current;
    try {
      const r = await c.forkSession(id);
      const sessionHint = {
        cwd: source?.cwd ?? server?.cwd ?? "",
        source: "interactive",
        ...(r.agentRef ? { agentRef: r.agentRef } : {}),
      };
      attachedSessionsRef.current.add(r.sessionId);
      setTranscripts((tr) => ({
        ...tr,
        [r.sessionId]: r.history.map((m): ConversationItem =>
          m.role === "user"
            ? { kind: "user", text: displayHistoryText(m.text) }
            : { kind: "text", text: m.text },
        ),
      }));
      rememberSession(r.sessionId, sessionHint);
      await refreshSessions();
      const forked = sessionsRef.current.find((session) => session.id === r.sessionId);
      if (
        forked
        && sessionActivationAllowed(requestId, sessionOpenRequestRef.current, zoneRef.current, forked)
      ) {
        activateSession(r.sessionId, forked);
      }
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
  };
  const openWorkbenchSession = async (session: SessionInfo) => {
    const place = sessionPlace(session);
    if (place !== "chat" && place !== "projects") return;
    if (zoneRef.current !== place && !setZone(place)) return;
    await openSession(session.id);
  };
  const sessRow = (s: SessionInfo, facet?: WorkbenchInboxTarget["kind"]) => {
    const agentName = availableAgents.find((agent) => agent.ref === mainAgentRef(s.agentRef))?.name
      ?? (s.agentRef || "Hara");
    const workspaceName = s.sourceName
      || (isAssistantCwd(s.cwd) ? t("workbenchPersonal") : basename(s.cwd));
    return (
    <div key={s.id} className={`sess inbox-session ${s.id === active ? "on" : ""}`} onClick={() => void openWorkbenchSession(s)}>
      <div className="title">
        {busy[s.id] && <span className="live">●</span>}
        {unread[s.id] && <span className="dot" />}
        {editingId === s.id ? (
          <input
            className="renamein"
            autoFocus
            value={editTitle}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setEditTitle(e.target.value)}
            onKeyDown={(e) => {
              if (isImeCompositionKey(e.nativeEvent)) return;
              if (e.key === "Enter") void commitRename();
              if (e.key === "Escape") setEditingId(null);
            }}
            onBlur={() => void commitRename()}
          />
        ) : (
          <span className="ttext">{s.title || t("untitled")}</span>
        )}
        <span
          className="act"
          onClick={(e) => {
            e.stopPropagation();
            setEditingId(s.id);
            setEditTitle(s.title);
          }}
        >
          <IconEdit />
        </span>
        <span
          className={`act pin ${pins.includes(s.id) ? "pinned" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            togglePin(s.id);
          }}
        >
          <IconStar filled={pins.includes(s.id)} />
        </span>
        <span
          className="act"
          title={t("forkSess")}
          onClick={(e) => {
            e.stopPropagation();
            void forkIt(s.id);
          }}
        >
          <IconFork />
        </span>
        <span
          className="act"
          onClick={(e) => {
            e.stopPropagation();
            void archiveIt(s.id);
          }}
        >
          <IconArchive />
        </span>
        <span
          className="act danger"
          title={t("deleteSess")}
          onClick={(e) => {
            e.stopPropagation();
            void deleteIt(s.id);
          }}
        >
          <IconTrash />
        </span>
      </div>
      <div className="meta">
        {facet === "agent" ? workspaceName : agentName}
        {" · "}{s.model} · {s.updatedAt ? fmtTime(s.updatedAt) : t("newLabel")}
      </div>
    </div>
    );
  };

  const conversation = (temperament: "im" | "ide") => (
    <main className={`chat ${temperament}`}>
      {/* the permanent target anchor — you always know where this message lands */}
      <div className="anchor">
        {temperament === "im" ? (
          <div className="conversation-destination">
            {workbenchInboxMode === "agents" ? <button type="button" className="conversation-directory-button"
              aria-label={locale === "zh" ? "返回聊天列表" : "Back to chats"}
              onClick={() => { setContactDirectoryOpen(true); setWorkbenchInboxTarget(null); }}><IconBack size={18} /></button> : null}
            <button type="button" className="conversation-person" disabled={!activeAgent}
              aria-label={locale === "zh" ? `查看${activeAgent ? agentDisplayName(activeAgent) : "Hara"}的详情` : `View details for ${activeAgent ? agentDisplayName(activeAgent) : "Hara"}`}
              aria-haspopup="dialog" onClick={() => activeAgent && openAgentDetails(activeAgent.ref)}>
              {activeAgent ? <AgentPortrait agentRef={activeAgent.ref} name={activeAgent.name} identity={activeAgent.identity} systemRole={activeAgent.systemRole} size="small" /> : null}
              <span><b>{activeAgent ? agentDisplayName(activeAgent) : "Hara"}</b>
                <small>{active && busy[active] ? (locale === "zh" ? "正在跟进…" : "Following up…")
                  : activeAgent ? agentPublicTitle(activeAgent) : (locale === "zh" ? "你的 Hara 同事" : "Your Hara colleague")}</small></span>
              <IconChevronDown size={13} />
            </button>
          </div>
        ) : (
          <span>
            {t("anchorRepo")}
            <b>{activeSession ? basename(activeSession.cwd) : "—"}</b> <span className="dim">{activeSession?.cwd}</span>
          </span>
        )}
        <div className="anchor-actions">
          {temperament === "ide" ? <AgentPicker
            agents={availableAgents}
            currentAgentRef={activeSession?.agentRef}
            dismissedAgentRefs={agentCatalog?.dismissedAgentRefs}
            locale={locale}
            onSelect={(agentRef) => {
              const agent = availableAgents.find((candidate) => candidate.ref === agentRef);
              // Imported OpenClaw Agents are global addresses with their own execution workspaces. Prefer
              // every explicit Agent home; native portable globals advertise an empty home and stay local.
              const targetCwd = agent?.home || activeSession?.cwd || server?.cwd || "";
              if (targetCwd) void openAgentConversation(agentRef, targetCwd);
            }}
          /> : null}
          {temperament === "ide" &&
            activeSession &&
            (projPanels[activeSession.cwd] ?? [])
              .filter((sp) => plugins?.find((plugin) => plugin.name === sp.plugin)?.enabled !== false)
              .map((sp) => (
                <button
                  key={sp.id}
                  className={`paneltab ${
                    extensionDockState.tabs.some((tab) =>
                      tab.type === "legacy-panel"
                      && tab.id === `panel:${activeSession.id}:${sp.plugin}:${sp.id}`)
                      ? "on"
                      : ""
                  }`}
                  disabled={panelBusy === panelOperationKey(sp.plugin, sp.id)}
                  onMouseEnter={() => warmModule(loadExtensionDock())}
                  onFocus={() => warmModule(loadExtensionDock())}
                  onClick={() => void toggleExtensionPanel(sp, activeSession.cwd)}
                >
                  {panelBusy === panelOperationKey(sp.plugin, sp.id) ? "…" : `◧ ${sp.title}`}
                </button>
              ))}
          {activeSession && contextExtensionTabs.length === 0 ? (
            <Suspense
              fallback={(
                <button type="button" className="paneltab extension-view-launcher-fallback" disabled>
                  + {t("extensionAdd")}
                </button>
              )}
            >
              <ExtensionViewLauncher
                items={extensionAddItems}
                label={t("extensionAdd")}
                variant="anchor"
                onSelect={openExtensionItem}
              />
            </Suspense>
          ) : (
            <button
              type="button"
              className={`paneltab extension-screen-toggle${contextExtensionScreenVisible ? " on" : ""}`}
              aria-pressed={contextExtensionScreenVisible}
              disabled={!activeSession}
              title={contextExtensionTabs.length === 0
                ? t("extensionEmpty")
                : contextExtensionScreenVisible ? t("extensionHide") : t("extensionShow")}
              onClick={toggleCurrentExtensionScreen}
            >
              ◫ {t("extensionScreen")}
              <span className="extension-screen-count">{contextExtensionTabs.length}</span>
            </button>
          )}
        </div>
      </div>
      {!active ? (
        temperament === "im" ? (
          <div className="workstarter-scroll">
            <WorkStarter
              locale={locale}
              busy={starterBusy}
              onStart={startFromWorkbench}
              onPickFiles={pickComposerFiles}
              onPickDirectory={pickComposerDirectory}
              onPasteImages={persistPastedImages}
              onDropPaths={classifyDroppedComposerAttachments}
            />
          </div>
        ) : (
          <div className="center dim">{t("pickSession")}</div>
        )
      ) : (
        <>
          {taskApprovalStatusSurface}
          <ConversationTimeline
            items={items}
            busy={!!busy[active]}
            assistantName={activeAgent ? agentDisplayName(activeAgent) : "Hara"}
            taskState={taskStates[active]}
            sessionId={active}
            taskApprovalSupported={taskApprovalSupported && !readOnlySessions[active]}
            displayMode={executionViewMode}
            bottomRef={bottomRef}
            t={t}
            onRewind={timelineRewind}
            onApproval={timelineApproval}
            onContinueTask={timelineContinue}
            onDecision={timelineDecision}
            interactionCards={delegatedInteractionSurface}
          />
          {temperament === "im" && pendingColleagueSchedule?.sessionId === active && (
            <ColleagueScheduleCard draft={pendingColleagueSchedule.draft}
              colleagueName={activeAgent ? agentDisplayName(activeAgent) : pendingColleagueSchedule.agentRef}
              locale={locale} busy={colleagueScheduleBusy} error={colleagueScheduleError}
              onChange={(draft) => setPendingColleagueSchedule((current) => current?.sessionId === active ? { ...current, draft } : current)}
              onConfirm={() => void confirmColleagueSchedule()}
              onCancel={() => {
                setInput(pendingColleagueSchedule.draft.task);
                setPendingColleagueSchedule(null);
                setColleagueScheduleError("");
              }} />
          )}
          {temperament === "im" && colleagueScheduleNotice?.sessionId === active && !pendingColleagueSchedule && (
            <p className="colleague-schedule-result" role="status">{locale === "zh" ? `已为这位同事创建定时：${colleagueScheduleNotice.name}。右侧列表可管理。` : `Created for this colleague: ${colleagueScheduleNotice.name}. Manage it on the right.`}</p>
          )}
          {(queue[active!] ?? []).length > 0 && (
            <div className="steerq">
              {(queue[active!] ?? []).map((queued, i) => (
                <div key={i} className="steer-item">
                  <span className="steer-txt">
                    {queued.text || (locale === "zh" ? "附件消息" : "Attachment message")}
                    {!!queued.attachments?.length && `  · ${queued.attachments.length} ${locale === "zh" ? "个上下文" : "items"}`}
                  </span>
                  {!busy[active!] && (
                    <button
                      className="linky"
                      aria-label={locale === "zh" ? "重试这条排队消息" : "Retry this queued message"}
                      title={locale === "zh" ? "重试" : "Retry"}
                      onClick={() => retryQueuedInput(active!, i)}
                    >
                      <IconRefresh size={13} />
                    </button>
                  )}
                  <button
                    className="linky"
                    aria-label={locale === "zh" ? "取消这条排队消息" : "Cancel this queued message"}
                    title={locale === "zh" ? "取消排队" : "Cancel queued input"}
                    onClick={() => cancelQueuedInput(active!, i)}
                  >
                    <IconClose size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {timelineHasNewContent ? (
            <div className="timeline-new-content-anchor">
              <button type="button" onClick={scrollTimelineToLatest}>
                <span aria-hidden>↓</span>
                {locale === "zh" ? "查看新消息" : "Jump to new messages"}
              </button>
            </div>
          ) : null}
          <div className="inputbar">
            {ac.open && (
              <div className="fileac">
                {ac.items.map((it, i) => (
                  <div key={it.v} className={`fitem ${i === ac.sel ? "on" : ""}`} onMouseDown={(e) => (e.preventDefault(), pickMention(it.v))}>
                    {ac.mode === "skill" ? `/${it.v}` : it.v}
                    {it.hint && <span className="fhint"> — {it.hint}</span>}
                  </div>
                ))}
              </div>
            )}
            <div className={`composer-shell ${composerDragActive ? "drop-active" : ""}`}>
              {composerDragActive ? (
                <div className="workstarter-drop-note composer-drop-note" role="status">
                  <span aria-hidden="true">▱</span>
                  <strong>
                    {locale === "zh"
                      ? "松开后加入本轮上下文"
                      : "Drop to add these files to this turn"}
                  </strong>
                </div>
              ) : null}
              {activeComposerWorkObject || pendingAttachments.length > 0 ? (
              <div className="composer-context-row">
                {activeComposerWorkObject && (
                  <span
                    className="composer-active-work-object"
                    data-kind={activeComposerWorkObject.surfaceKind}
                    title={activeComposerWorkObject.title}
                    aria-label={`${locale === "zh" ? "作用于" : "Targets"}: ${activeComposerWorkObject.title}`}
                  >
                    <span aria-hidden>↗</span>
                    <span className="composer-active-work-object-label">
                      {locale === "zh" ? "作用于" : "targets"}
                    </span>
                    <span className="composer-active-work-object-name">
                      {activeComposerWorkObject.title}
                    </span>
                  </span>
                )}
                {pendingAttachments.map((attachment) => (
                  <span
                    key={attachment.id}
                    className={`composer-attachment-chip ${attachment.kind}`}
                    title={attachment.path}
                  >
                    <span aria-hidden="true">
                      {attachment.kind === "image" ? "▧" : attachment.kind === "directory" ? "▱" : "▤"}
                    </span>
                    <span className="composer-attachment-name">{attachment.name}</span>
                    <button
                      className="composer-chip-remove"
                      aria-label={`${locale === "zh" ? "移除" : "Remove"} ${attachment.name}`}
                      onClick={() => updateComposerDraft(active, (draft) => ({
                        ...draft,
                        attachments: draft.attachments.filter((item) => item.id !== attachment.id),
                      }))}
                    >
                      <IconClose size={12} />
                    </button>
                  </span>
                ))}
              </div>
              ) : null}
              {activeReadOnlySession && (
                <div className="composer-readonly-warning" role="status">
                  <span>
                    <strong>{locale === "zh" ? "当前仅查看本地历史" : "Viewing local history only"}</strong>
                    <small>
                      {locale === "zh"
                        ? "原连接或模型当前不可用；历史仍保留在本机，尚未发送给其他连接。"
                        : "The original connection or model is unavailable. History remains local and has not been sent elsewhere."}
                    </small>
                  </span>
                  <button
                    className="linky"
                    onClick={openConnectionPicker}
                  >
                    {locale === "zh" ? "选择连接并携带上下文继续" : "Choose a connection and continue with context"}
                  </button>
                </div>
              )}
              {activeAgentDismissed && !activeReadOnlySession && (
                <div className="composer-readonly-warning" role="status">
                  <span>
                    <strong>{locale === "zh" ? "这个 Agent 已解除雇佣" : "This Agent has been dismissed"}</strong>
                    <small>
                      {locale === "zh"
                        ? "历史对话仍保留在本机；重新从人才市场雇佣后，才可继续派发任务。"
                        : "Conversation history remains on this device. Re-hire the Agent from the talent market before assigning more work."}
                    </small>
                  </span>
                  <button className="linky" onClick={openTalentMarket}>
                    {locale === "zh" ? "前往人才市场" : "Open talent market"}
                  </button>
                </div>
              )}
              {activeModelConnectionFailure && !activeReadOnlySession && (
                <div className="composer-capability-warning composer-route-auth-warning" role="alert">
                  <span>
                    <strong>
                      {activeModelConnectionFailure === "quota"
                        ? (locale === "zh" ? "服务商报告当前连接额度或余额不足" : "The provider reports insufficient allowance or balance for this connection")
                        : (locale === "zh" ? "当前对话的模型连接已失效" : "This conversation's model connection is no longer valid")}
                    </strong>
                    <small>
                      {newSessionDefaultRoute
                        ? (locale === "zh"
                            ? `设置页验证的是新会话默认连接“${newSessionDefaultRoute.label}”；当前对话仍固定在“${currentRouteLabel}”。请选择新连接并携带上下文继续。`
                            : `Settings verified the new-chat default “${newSessionDefaultRoute.label}”; this conversation is still pinned to “${currentRouteLabel}”. Choose a new connection and continue with context.`)
                        : activeModelConnectionFailure === "quota"
                          ? (locale === "zh"
                              ? `请在服务商处核验“${currentRouteLabel}”的额度或重置时间，或选择另一条可用连接并携带上下文继续。`
                              : `Check the allowance or reset time for “${currentRouteLabel}” with its provider, or choose another available connection and continue with context.`)
                          : (locale === "zh"
                              ? `请更新“${currentRouteLabel}”的凭据，或选择另一条可用连接并携带上下文继续。`
                              : `Update credentials for “${currentRouteLabel}”, or choose another available connection and continue with context.`)}
                    </small>
                  </span>
                  <div className="composer-capability-actions">
                    <button
                      className="linky"
                      onClick={openConnectionPicker}
                    >
                      {locale === "zh" ? "选择连接并继续" : "Choose connection & continue"}
                    </button>
                    <button
                      className="linky"
                      onClick={() => openModelConnections(currentSessionProfileId)}
                    >
                      {activeModelConnectionFailure === "quota"
                        ? (locale === "zh" ? "查看当前连接" : "Review current connection")
                        : (locale === "zh" ? "更新当前连接" : "Update current connection")}
                    </button>
                  </div>
                </div>
              )}
              {activeAttachmentIssue && (
                <div className="composer-capability-warning" role="status">
                  <span>{attachmentIssueText(locale, activeAttachmentIssue)}</span>
                  {(activeAttachmentIssue === "image-unsupported" || activeAttachmentIssue === "image-unknown") && (
                    <div className="composer-capability-actions">
                      <button
                        className="linky"
                        onClick={() => {
                          setAttachmentMenuOpen(false);
                          setModelPickerOpen(false);
                          setVisionSettingsFocusRequest((request) => request + 1);
                          setSetSec("providers");
                          setZone("settings");
                        }}
                      >
                        {locale === "zh" ? "配置识图前置" : "Configure vision-first"}
                      </button>
                      <button
                        className="linky"
                        onClick={() => {
                          setAttachmentMenuOpen(false);
                          setModelPickerOpen(true);
                        }}
                      >
                        {locale === "zh" ? "打开模型列表" : "Open model list"}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {activeModelUnavailable && activeModelInfo && (
                <div className="composer-capability-warning composer-model-warning" role="alert">
                  <span>
                    {locale === "zh"
                      ? `模型 ${activeModelInfo.current} 已不在当前连接的授权目录中，发送已暂停。`
                      : `Model ${activeModelInfo.current} is no longer in this connection's authorized catalog. Sending is paused.`}
                  </span>
                  <button
                    className="linky"
                    onClick={() => {
                      if (activeModelInfo.recommendedModel) {
                        void changeModel(activeModelInfo.recommendedModel, undefined);
                      } else {
                        setAttachmentMenuOpen(false);
                        setModelPickerOpen(true);
                      }
                    }}
                  >
                    {activeModelInfo.recommendedModel
                      ? (locale === "zh"
                          ? `切换到 ${activeModelInfo.recommendedModel}`
                          : `Switch to ${activeModelInfo.recommendedModel}`)
                      : (locale === "zh" ? "选择可用模型" : "Choose an available model")}
                  </button>
                </div>
              )}
              <ComposerInputRow inputRef={inputRef} value={input} busy={!!active && !!busy[active]}
                canSend={activeDraftCanSend} sendLabel={t("send")} stopLabel={t("stop")}
                onSend={() => void sendMsg()} onStop={() => active && void stopTurn(active)}>
                <textarea
                  ref={inputRef}
                  rows={1}
                  aria-label={locale === "zh" ? "消息" : "Message"}
                  value={input}
                  disabled={!!activeReadOnlySession || activeAgentDismissed}
                  placeholder={activeAgentDismissed
                    ? (locale === "zh"
                        ? "该 Agent 已离职；重新雇佣后可继续对话"
                        : "This Agent was dismissed; re-hire it to continue")
                    : activeReadOnlySession
                    ? (locale === "zh"
                        ? "这是只读历史；请选择连接并复制上下文后继续"
                        : "Read-only history; choose a connection and copy context to continue")
                    : locale === "zh"
                      ? `发消息给 ${activeAgent ? agentDisplayName(activeAgent) : "Hara"}…`
                      : `Message ${activeAgent ? agentDisplayName(activeAgent) : "Hara"}…`}
                  onPaste={(e) => void pasteImages(e)}
                  onCompositionStart={() => {
                    inputCompositionRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    inputCompositionRef.current = false;
                  }}
                  onChange={(e) => {
                    setInput(e.target.value);
                    trackComposer(e.target.value, e.target.selectionStart ?? e.target.value.length);
                  }}
                  onKeyDown={(e) => {
                    // Enter commits an active CJK IME composition. Treating that key as a composer
                    // command either sends an unfinished message or selects an autocomplete result.
                    if (inputCompositionRef.current || isImeCompositionKey(e.nativeEvent)) return;
                    if (ac.open && ac.items.length > 0) {
                      if (e.key === "ArrowDown") return (e.preventDefault(), setAc((a) => ({ ...a, sel: (a.sel + 1) % a.items.length })));
                      if (e.key === "ArrowUp") return (e.preventDefault(), setAc((a) => ({ ...a, sel: (a.sel - 1 + a.items.length) % a.items.length })));
                      if (e.key === "Tab" || e.key === "Enter") return (e.preventDefault(), pickMention(ac.items[ac.sel].v));
                      if (e.key === "Escape") return (e.preventDefault(), setAc((a) => ({ ...a, open: false })));
                    }
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void sendMsg();
                    }
                  }}
                />
              </ComposerInputRow>
              <div className="composer-toolbar">
                <div className="composer-popover-anchor">
                  <button
                    className="composer-tool-button"
                    disabled={!!activeReadOnlySession || activeAgentDismissed}
                    aria-expanded={attachmentMenuOpen}
                    onClick={() => {
                      setModelPickerOpen(false);
                      setAttachmentMenuOpen((open) => !open);
                    }}
                  >
                    <span aria-hidden="true"><IconPlus size={15} /></span>
                    {locale === "zh" ? "添加上下文" : "Add context"}
                  </button>
                  {attachmentMenuOpen && (
                    <div className="composer-menu attachment-menu">
                      <button onClick={() => void attachPickedFiles("image")}>
                        <span aria-hidden="true"><IconImage size={17} /></span>
                        <span>
                          <strong>{locale === "zh" ? "选择图片" : "Choose images"}</strong>
                          <small>{locale === "zh" ? "支持 PNG、JPEG、GIF、WebP" : "PNG, JPEG, GIF, or WebP"}</small>
                        </span>
                      </button>
                      <button onClick={() => void attachPickedFiles("file")}>
                        <span aria-hidden="true"><IconDocument size={17} /></span>
                        <span>
                          <strong>{locale === "zh" ? "选择文件" : "Choose files"}</strong>
                          <small>{locale === "zh" ? "文本直接读取；其他格式交给本地工具" : "Text is read locally; other formats use tools"}</small>
                        </span>
                      </button>
                      <button
                        disabled={Boolean(artifactBusy)}
                        onClick={() => {
                          setAttachmentMenuOpen(false);
                          void importDeliverableIntoWorkbench();
                        }}
                      >
                        <span aria-hidden="true"><IconDocument size={17} /></span>
                        <span>
                          <strong>{t("openDeliverable")}</strong>
                          <small>{t("openDeliverableHint")}</small>
                        </span>
                      </button>
                      <button onClick={() => void attachPickedDirectory()}>
                        <span aria-hidden="true"><IconFolder size={17} /></span>
                        <span>
                          <strong>{locale === "zh" ? "添加目录到本轮" : "Add folder to this turn"}</strong>
                          <small>{locale === "zh" ? "只建立有界清单，不整目录注入模型" : "Bounded inventory; never injects the whole folder"}</small>
                        </span>
                      </button>
                      <button onClick={() => {
                        setAttachmentMenuOpen(false);
                        void openProject();
                      }}>
                        <span aria-hidden="true"><IconArrowUpRight size={17} /></span>
                        <span>
                          <strong>{locale === "zh" ? "切换 Agent 工作区" : "Switch Agent workspace"}</strong>
                          <small>{locale === "zh" ? "为后续任务绑定这个文件夹；当前历史保持不变" : "Bind the folder for following tasks; current history stays unchanged"}</small>
                        </span>
                      </button>
                    </div>
                  )}
                </div>
                {active && <ConversationCodingConnection key={active} client={clientRef.current} sessionId={active}
                  personal={activeSpaceId === "personal"} disabled={!!activeReadOnlySession || activeAgentDismissed}
                  busy={!!busy[active]} locale={locale} />}
                {activeSession && (
                  <div className="composer-popover-anchor model-anchor">
                    <button
                      className={`model-pill ${activeStagedModelChange ? "staged" : ""} ${activeModelUnavailable ? "unavailable" : ""}`}
                      aria-expanded={modelPickerOpen}
                      aria-label={locale === "zh" ? "打开当前对话的运行设置" : "Open runtime settings for this conversation"}
                      title={busy[active]
                        ? (locale === "zh"
                            ? `${currentRouteBadgeLabel} · ${displayedModel}；当前轮保持不变，选择会用于下一轮`
                            : `${currentRouteBadgeLabel} · ${displayedModel}; the current turn stays unchanged and selections apply to the next turn`)
                        : `${currentRouteBadgeLabel} · ${displayedModel}`}
                      onClick={() => {
                        setAttachmentMenuOpen(false);
                        setModelPickerOpen((open) => !open);
                        setModelConnectionPickerMode(false);
                      }}
                    >
                      <span aria-hidden="true"><IconCog size={14} /></span>
                      <span className="model-pill-main">
                        {locale === "zh" ? "运行设置" : "Runtime"}
                      </span>
                      {newSessionDefaultRoute ? (
                        <span className="model-route pinned">
                          {locale === "zh" ? "本对话已固定" : "Pinned here"}
                        </span>
                      ) : null}
                      {activeStagedModelChange && (
                        <span className="model-next-turn">
                          {locale === "zh" ? "下一轮" : "Next turn"}
                        </span>
                      )}
                      <span aria-hidden="true"><IconChevronDown size={13} /></span>
                    </button>
                    {modelPickerOpen && (
                      <div className="composer-menu model-menu">
                        <div className="model-menu-head">
                          <strong>{modelConnectionPickerMode
                            ? (locale === "zh" ? "选择模型连接" : "Choose a model connection")
                            : (locale === "zh" ? "运行设置" : "Runtime settings")}</strong>
                          {modelConnectionPickerMode ? <ModelConnectionRecovery
                            label={currentRouteLabel} provider={currentPersonalConnection?.provider ?? activeModelInfo?.entries?.find((entry) => entry.id === activeSession.model)?.providerId}
                            model={activeSession.model} failure={activeModelConnectionFailure}
                            hasNativeImages={activeHistoryHasNativeImages} locale={locale}
                            onManage={() => openModelConnections(currentSessionProfileId)} /> : null}
                          <small className="runtime-menu-scope">
                            {modelConnectionPickerMode
                              ? (locale === "zh" ? "这里只列当前空间已保存的其他连接；新增连接请进入“管理模型与连接”。" : "Only other saved connections in this Space appear. Add a connection in Models & connections.")
                              : locale === "zh"
                              ? "默认继承全局模型连接；这里的覆盖只用于当前对话的下一执行段。"
                              : "Global model connections are the default. Overrides here apply only to this conversation's next execution segment."}
                          </small>
                          {!modelConnectionPickerMode && <div className="runtime-menu-controls">
                            {activeSession
                              && !isAutomated(activeSession)
                              && clientRef.current?.supports("session.set-approval") ? (
                              <label>
                                <span>{locale === "zh" ? "权限" : "Permissions"}</span>
                                <select
                                  className={`approval-select${activeApproval === "full-auto" ? " is-full-auto" : ""}`}
                                  aria-label={locale === "zh" ? "当前会话权限模式" : "Current conversation permission mode"}
                                  value={activeApproval}
                                  disabled={!!activeReadOnlySession || !!busy[activeSession.id]}
                                  onChange={(event) => void changeApproval(event.target.value as ApprovalMode)}
                                >
                                  <option value="suggest">{locale === "zh" ? "逐次确认" : "Ask"}</option>
                                  <option value="auto-edit">{locale === "zh" ? "自动编辑" : "Auto edit"}</option>
                                  <option value="full-auto">{locale === "zh" ? "完全自动" : "Full auto"}</option>
                                </select>
                              </label>
                            ) : null}
                            {active && activeModelInfo && activeComposerEffortLevels.length > 0 ? (
                              <label>
                                <span>{locale === "zh" ? "思考" : "Thinking"}</span>
                                <select
                                  className={`effort-select ${activeStagedModelChange ? "staged" : ""}`}
                                  aria-label={locale === "zh" ? "思考强度" : "Reasoning effort"}
                                  value={displayedEffort}
                                  onChange={(e) => void changeModel(undefined, e.target.value)}
                                >
                                  <option value="">{locale === "zh" ? "自动" : "Auto"}</option>
                                  {activeComposerEffortLevels.map((level) => (
                                    <option key={level} value={level}>{thinkingLabel(locale, level)}</option>
                                  ))}
                                </select>
                              </label>
                            ) : null}
                          </div>}
                          {(busy[active] || activeStagedModelChange) && (
                            <p className="model-menu-status" role="status">
                              {busy[active]
                                ? (locale === "zh"
                                    ? `本轮继续使用 ${activeSession.model}；这里的选择从下一轮生效。`
                                    : `This turn continues with ${activeSession.model}; choices here apply to the next turn.`)
                                : (locale === "zh"
                                    ? `正在应用 ${displayedModel}，发送前会再次确认。`
                                    : `Applying ${displayedModel}; Hara will confirm it again before sending.`)}
                            </p>
                          )}
                          {newSessionDefaultRoute && (
                            <p className="model-menu-route-notice" role="status">
                              {locale === "zh"
                                ? `当前会话仍绑定“${currentRouteLabel}”；新会话默认使用“${newSessionDefaultRoute.label}”。选择下方${newSessionDefaultRoute.kind === "organization" ? "企业" : "个人"}连接后，Hara 会先确认，再复制当前上下文继续。`
                                : `This conversation stays on “${currentRouteLabel}”; new conversations default to “${newSessionDefaultRoute.label}”. Choose a ${newSessionDefaultRoute.kind === "organization" ? "managed" : "personal"} connection below; Hara confirms before copying context to continue.`}
                            </p>
                          )}
                          {companyPersonalConnectionsBlocked && (
                            <p className="model-menu-route-notice" role="status">
                              {locale === "zh"
                                ? "该公司的管理员未允许使用成员个人 Key；这里只显示公司托管模型。"
                                : "This company does not allow member-owned API keys. Only managed company models are shown."}
                            </p>
                          )}
                          <input
                            autoFocus
                            value={modelSearch}
                            onChange={(event) => setModelSearch(event.target.value)}
                            placeholder={modelConnectionPickerMode
                              ? (locale === "zh" ? "搜索已保存的连接" : "Search saved connections")
                              : (locale === "zh" ? "搜索模型或供应商" : "Search models or providers")}
                          />
                        </div>
                        <div className="model-menu-list">
                          {visibleModelEntries.map((entry) => (
                            <button
                              key={entry.id}
                              className={entry.id === displayedModel ? "selected" : ""}
                              aria-current={entry.id === displayedModel ? "true" : undefined}
                              disabled={activeHistoryHasNativeImages && entry.attachmentCapabilities?.image.mode !== "native"}
                              onClick={() => void changeModel(entry.id, undefined)}
                            >
                              <span className="model-row-copy">
                                <strong>{entry.id}</strong>
                                <small>
                                  {entry.providerId || (locale === "zh" ? "当前供应商" : "Current provider")}
                                  {" · "}
                                  {imageCapabilityText(locale, entry.attachmentCapabilities)}
                                </small>
                              </span>
                              <span className="model-row-state">
                                {entry.id === activeSession.model && (
                                  <small>{locale === "zh" ? "当前" : "Current"}</small>
                                )}
                                {entry.id === activeStagedModelChange?.model && (
                                  <strong>{locale === "zh" ? "下一轮" : "Next"}</strong>
                                )}
                                {!activeStagedModelChange && entry.id === activeSession.model && (
                                  <span aria-hidden="true">✓</span>
                                )}
                              </span>
                            </button>
                          ))}
                          {visiblePersonalConnectionRoutes.map((connection) => (
                            <section
                              className="model-route-group personal"
                              data-profile-id={connection.id}
                              key={connection.id}
                            >
                              <div className="model-route-heading">
                                <span>
                                  {activeSpaceId === "personal"
                                    ? (locale === "zh" ? "个人连接" : "Personal")
                                    : (locale === "zh" ? "我的连接" : "My connection")} · {connection.label}
                                </span>
                                <small>
                                  {connection.active
                                    ? (locale === "zh" ? "新会话默认" : "New-chat default")
                                    : connection.provider}
                                </small>
                              </div>
                              <button
                                type="button"
                                className="model-route-option"
                                disabled={modelConnectionTransferPending || !connectionCanCopyNativeImages(activeHistoryHasNativeImages, connection.capabilities?.imageInput)}
                                onClick={() => void startPersonalConnectionSession(connection)}
                              >
                                <span className="model-row-copy">
                                  <strong>{connection.model}</strong>
                                  <small>
                                    {connection.label} · {activeSpaceId === "personal"
                                      ? (locale === "zh" ? "个人直连" : "Direct")
                                      : (locale === "zh" ? "公司数据 · 个人计费" : "Company data · Personal billing")}
                                  </small>
                                </span>
                                <span className="model-row-state">
                                  <strong>{connectionCanCopyNativeImages(activeHistoryHasNativeImages, connection.capabilities?.imageInput)
                                    ? (locale === "zh" ? "复制并继续" : "Copy & continue")
                                    : (locale === "zh" ? "需支持图片的模型" : "Image support required")}</strong>
                                </span>
                              </button>
                            </section>
                          ))}
                          {visibleOrganizationModelRoutes.map(({ connection, models }) => (
                            <section
                              className="model-route-group"
                              data-profile-id={connection.id}
                              key={connection.id}
                            >
                              <div className="model-route-heading">
                                <span>
                                  {locale === "zh" ? "企业连接" : "Organization"} · {connection.label}
                                </span>
                                <small>
                                  {connection.active
                                    ? (locale === "zh" ? "新会话默认" : "New-chat default")
                                    : connection.gatewayHost}
                                </small>
                              </div>
                              {models.map((model) => (
                                <button
                                  type="button"
                                  className="model-route-option"
                                  key={`${connection.id}:${model}`}
                                  disabled={modelConnectionTransferPending}
                                  onClick={() => void startOrganizationSession(connection, model)}
                                >
                                  <span className="model-row-copy">
                                    <strong>{model}</strong>
                                    <small>
                                      {connection.label} · {locale === "zh" ? "企业托管" : "Managed"}
                                    </small>
                                  </span>
                                  <span className="model-row-state">
                                    <strong>{locale === "zh" ? "复制并继续" : "Copy & continue"}</strong>
                                  </span>
                                </button>
                              ))}
                            </section>
                          ))}
                          {visibleModelEntries.length === 0
                            && visiblePersonalConnectionRoutes.length === 0
                            && visibleOrganizationModelRoutes.length === 0 && (
                            <div className="model-empty">
                              {modelConnectionPickerMode
                                ? (locale === "zh" ? "没有其他匹配的已保存连接，请管理当前连接或新增连接。" : "No other matching saved connections. Manage the current connection or add another.")
                                : (locale === "zh" ? "没有匹配的模型" : "No matching models")}
                            </div>
                          )}
                        </div>
                        <button
                          className="model-manage"
                          onClick={() => openModelConnections()}
                        >
                          {locale === "zh" ? "管理模型与连接…" : "Manage models and connections…"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {activeStagedModelChange ? (
                  <span className="model-change-status" role="status">
                    {locale === "zh" ? "下一轮" : "Next"} · {activeStagedModelChange.model}
                    {" · "}
                    {locale === "zh" ? "思考" : "Thinking"} · {activeStagedModelChange.effort
                      ? thinkingLabel(locale, activeStagedModelChange.effort)
                      : (locale === "zh" ? "自动" : "Auto")}
                  </span>
                ) : active && busy[active] ? (
                  <span className="model-change-status quiet">
                    {locale === "zh" ? "运行中 · 可预选下一轮" : "Running · choose for next turn"}
                  </span>
                ) : null}
                {(() => {
                  const cx = active ? ctxMap[active] : undefined;
                  if (!cx || cx.pct < 70) return null;
                  const heat = cx.pct >= 80 ? "hot" : cx.pct >= 60 ? "warm" : "";
                  return (
                    <span className={`ctxm ${heat}`} title={`${t("ctxTip")} — ${cx.lastInput.toLocaleString()} / ${cx.window.toLocaleString()} tokens`}>
                      <span className="ctxbar">
                        <span style={{ width: `${Math.min(cx.pct, 100)}%` }} />
                      </span>
                      {cx.pct}%
                      {cx.pct >= 50 && (
                        <button className="linky" disabled={!!busy[active]} onClick={() => void compactNow()}>
                          {t("compact")}
                        </button>
                      )}
                    </span>
                  );
                })()}
                {pendingAttachments.length > 0 ? (
                  <span className="composer-capability-summary">
                    {imageCapabilityText(locale, activeComposerAttachmentCapabilities)}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </>
      )}
    </main>
  );

  // The module dock is preference-driven. Core modules and enabled plugin work panels contribute stable
  // IDs; panel clicks still pass through project detection and the isolated local launcher. Notification
  // invariant: interruption (needs a human) → red dot; ambient (ran, left a trace) → count chip.
  const railLabelsById: Record<string, string> = {
    "core.chat": t("zoneWorkbench"),
    "core.tasks": t("zoneAuto"),
    "core.groups": t("zoneGroups"),
  };
  const pluginRailLabels = Object.fromEntries(
    pluginNavigation.map((contribution) => [contribution.id, contribution.title]),
  );
  const hasOrganizationWorkspace = Boolean(organizationRoutes?.connections.length);
  const railContributions = availableNavigation(navigationContributions, {
    hasOrganizationWorkspace,
  }).filter((item) => item.id !== "core.tasks");
  const localResourceIsolationNotice = locale === "zh"
    ? "公司空间暂不显示本机全局的自动化与交付物；请切换到个人空间使用，避免跨公司混用。"
    : "Company Spaces do not expose machine-global automations or deliverables yet. Switch to Personal to keep company data isolated.";
  const advancedSidebarSettings = (
    <details className="settings-sidebar-advanced" open={sidebarPreferencesOpen}
      onToggle={(event) => setSidebarPreferencesOpen(event.currentTarget.open)}>
      <summary>
        <strong>{t("setModules")}</strong>
        <span>{t("moduleDockAdvancedHint")}</span>
      </summary>
      <ModuleDockSettings
        embedded
        contributions={railContributions}
        preferences={navigationPreferences}
        labels={{
          "core.chat": { title: t("zoneWorkbench"), description: t("moduleChatDescription") },
          "core.tasks": { title: t("zoneAuto"), description: t("moduleTasksDescription") },
          "core.groups": { title: t("zoneGroups"), description: t("moduleGroupsDescription") },
          ...Object.fromEntries(pluginNavigation.map((contribution) => [contribution.id, {
            title: contribution.title,
            description: contribution.description,
          }])),
        }}
        copy={{
          eyebrow: t("settingsPersonalize"), title: t("setModules"),
          description: t("moduleDockDescription"), cardTitle: t("moduleDockCardTitle"),
          cardDescription: t("moduleDockCardDescription"),
          visible: t("moduleVisible"), hidden: t("moduleHidden"),
          show: t("showModule"), hide: t("hideModule"),
          moveUp: t("moveModuleUp"), moveDown: t("moveModuleDown"),
          fixed: t("moduleWorkbenchFixed"), reset: t("moduleDockReset"),
          fixedTitle: t("moduleSettingsFixed"), fixedDescription: t("moduleSettingsFixedHint"),
        }}
        onVisibilityChange={(id, visible) => saveNavigationPreferences((current) =>
          withNavigationVisibility(navigationContributions, current, id, visible))}
        onMove={(id, direction) => saveNavigationPreferences((current) =>
          moveNavigation(railContributions, current, id, direction))}
        onReset={() => saveNavigationPreferences((current) =>
          resetNavigationPreferences(railContributions, current))}
      />
    </details>
  );
  const settingsAutomationOpen = settingsOpen && setSec === "automations";
  const automationReplaySurface = autoReplay ? (
    <div className="automation-replay-surface">
      <div className="anchor">
        <button className="linky" onClick={() => {
          sessionOpenRequestRef.current += 1;
          setAutoReplay(null);
        }}>{t("backToBoard")}</button>
        <span className="botlab">{autoReplay.sourceName || "auto"}</span>
        <b className="rotitle">{autoReplay.title}</b>
        <span className="robadge">{t("readonlyAuto")}</span>
        <button className="paneltab" disabled={autoForking} onClick={() => void continueManually()}>
          ⑂ {t("forkFromHere")}
        </button>
      </div>
      <div className="scroll">
        {autoReplay.items.map((message, index) => message.role === "user" ? (
          <div key={index} className="msg user ro">{message.text}</div>
        ) : <AssistantMessage key={index} text={message.text} t={t} />)}
      </div>
    </div>
  ) : null;
  // One result surface for Settings and an explicitly pinned shortcut. Automated history is
  // always read-only; only the user's fork action above starts an interactive conversation.
  const automationContent = activeSpaceId !== "personal" ? (
    <div className="autohint dim" role="status">{localResourceIsolationNotice}</div>
  ) : autoReplay ? automationReplaySurface : auto === "old-server" ? (
    <div className="autohint dim" role="status">{t("autoNeedsUpdate")}</div>
  ) : (
    <Suspense fallback={<div className="autohint dim" role="status">{t("loading")}</div>}>
      {settingsAutomationOpen ? (
        <AutomationSidebar
          compact
          copy={locale === "en" ? AUTOMATION_COPY_EN : undefined}
          jobs={auto?.jobs ?? null} sessions={auto?.sessions ?? null} scheduler={auto?.scheduler}
          view={autoView}
          onViewChange={(next) => {
            sessionOpenRequestRef.current += 1;
            setAutoView(next);
            setAutoReplay(null);
            if (next === "runs") markAutoSeen();
          }}
        />
      ) : null}
      <AutomationsPage
        key={autoView}
        copy={locale === "en" ? AUTOMATION_COPY_EN : undefined}
        jobs={auto?.jobs ?? null} sessions={auto?.sessions ?? null} scheduler={auto?.scheduler}
        view={autoView}
        // Workspace Automations is a cross-colleague diagnostic view. The colleague panel owns edits.
        add={undefined}
        update={undefined}
        run={undefined}
        toggle={undefined}
        delete={undefined}
        install={undefined}
        openReplay={openAutomationReplay}
        onManage={settingsAutomationOpen ? undefined : () => { openAutomations(autoView); }}
      />
    </Suspense>
  );
  const colleagueManagePanel = zone === "chat" && workbenchInboxMode === "agents"
    && activeAgent && !isRootAgent(activeAgent) && activeSession?.agentRef === activeAgent.ref
    && activeSpaceId === "personal" && !contactDirectoryOpen ? (
    <ColleagueManagePanel key={activeAgent.ref} agent={activeAgent} locale={locale}
      scheduleSupported={clientRef.current?.supportsFeature("automations.colleague-owner.v1") === true}
      jobs={auto && auto !== "old-server" ? auto.jobs.filter((job) => job.ownerBotId === activeAgent.ref) : null}
      onOpenProfile={() => openAgentProfile(activeAgent.ref)}
      onSaveProfile={async (name, bio) => {
        const client = clientRef.current;
        if (!client || !activeAgent.revision) throw new Error(locale === "zh" ? "同事资料不可编辑" : "Profile is not editable");
        const identity = activeAgent.identity;
        const result = await client.updateAgentProfile({
          ref: activeAgent.ref, expectedRevision: activeAgent.revision,
          profile: { displayName: name, bio,
            ...(identity?.title ? { title: identity.title } : {}),
            ...(identity?.traits ? { traits: identity.traits } : {}),
            ...(identity?.emoji ? { emoji: identity.emoji } : {}),
            ...(identity?.avatar ? { avatar: identity.avatar } : {}),
            ...(identity?.theme ? { theme: identity.theme } : {}),
            ...(identity?.accent ? { accent: identity.accent } : {}),
            ...(identity?.character ? { character: identity.character } : {}),
          },
          ...(active ? { sessionId: active } : { cwd: activeAgent.home || server?.cwd }),
        });
        setAgentCatalog(result.catalog);
      }}
      onToggle={async (job, enabled) => {
        if (job.ownerBotId !== activeAgent.ref) throw new Error("Schedule owner changed");
        const client = clientRef.current;
        if (!client) throw new Error("Hara engine is not connected");
        await client.toggleAutomation(job.id, enabled, activeAgent.ref);
        await refreshAuto();
      }}
      onUpdate={async (job, name, schedule, task, tz) => {
        if (job.ownerBotId !== activeAgent.ref) throw new Error("Schedule owner changed");
        const client = clientRef.current;
        if (!client) throw new Error("Hara engine is not connected");
        await client.validateAutomationSchedule(schedule, tz, job.id);
        await client.updateAutomation(job.id, { name, schedule, task, mode: "print", cwd: job.cwd, tz, ownerBotId: activeAgent.ref });
        await refreshAuto();
      }}
      onDelete={async (job) => {
        if (job.ownerBotId !== activeAgent.ref) throw new Error("Schedule owner changed");
        const client = clientRef.current;
        if (!client) throw new Error("Hara engine is not connected");
        await client.deleteAutomation(job.id, activeAgent.ref);
        await refreshAuto();
      }} />
  ) : null;
  const railItems: AppRailItem[] = visibleNavigation(
    railContributions,
    navigationPreferences,
  ).map((contribution) => {
    const pluginContribution = pluginNavigationById.get(contribution.id);
    let badge: AppRailItem["badge"];
    if (
      contribution.id === "core.chat"
      && sessions.some((session) => isWorkbenchConversation(session) && unread[session.id])
    ) {
      badge = { kind: "dot" };
    } else if (contribution.target === "auto" && autoUnread > 0) {
      badge = { kind: "count", count: autoUnread };
    }
    return {
      id: contribution.id,
      label: railLabelsById[contribution.id] ?? pluginRailLabels[contribution.id] ?? contribution.id,
      icon: contribution.icon,
      shortcut: "shortcut" in contribution
        ? contribution.shortcut
        : undefined,
      active: pluginContribution
        ? zone === "projects"
          && extensionDockState.tabs.some((tab) =>
            tab.type === "legacy-panel"
            && tab.plugin === pluginContribution.plugin
            && tab.panelId === pluginContribution.panelId
            && tab.owner.sessionId === active)
        : contribution.id === "core.chat"
          ? zone === "chat" || zone === "projects"
          : zone === contribution.target,
      badge,
    };
  });
  const rail = (
    <AppRail
      activePlace={settingsOpen ? "settings" : zone}
      items={railItems.filter((item) => item.id !== "core.tasks")}
      labels={{
        mainNavigation: t("mainNavigation"),
        settings: t("zoneSettings"),
        updateAvailable: t("updateAvail"),
      }}
      updateAvailable={updAvail}
      automationNotice={undefined}
      onSelect={(id) => {
        const contribution = CORE_NAVIGATION_CONTRIBUTIONS.find(
          (item) => item.id === id,
        );
        if (contribution) {
          const changed = setZone(contribution.id === "core.chat"
            ? (zoneRef.current === "chat" || zoneRef.current === "projects"
                ? zoneRef.current
                : workbenchPlaceRef.current)
            : contribution.target);
          if (changed && contribution.id === "core.chat") returnToAgentDirectory();
          return;
        }
        const pluginContribution = pluginNavigationById.get(id);
        const plugin = pluginsRef.current?.find(
          (candidate) => candidate.enabled && candidate.name === pluginContribution?.plugin,
        );
        const panel = plugin?.panels?.find(
          (candidate) => candidate.id === pluginContribution?.panelId,
        );
        if (plugin && panel) {
          const existing = extensionDockState.tabs.find((tab) =>
            tab.type === "legacy-panel"
            && tab.plugin === plugin.name
            && tab.panelId === panel.id
            && tab.owner.sessionId === rememberedSessionsForSpace().projects);
          if (existing) {
            if (!discardCurrentExtensionDraft()) return;
            setExtensionDockState((state) => activateExtensionTab(state, existing.id));
            if (!setZone("projects")) return;
          } else {
            void openPanel(plugin.name, panel);
          }
        }
      }}
      onIntent={(id) => {
        const contribution = CORE_NAVIGATION_CONTRIBUTIONS.find(
          (item) => item.id === id,
        );
        if (contribution) preloadPlace(contribution.id === "core.chat"
          ? workbenchPlaceRef.current
          : contribution.target);
        else if (pluginNavigationById.has(id)) warmModule(loadExtensionDock());
      }}
      onSelectSettings={() => setZone("settings")}
      onIntentSettings={() => preloadSettingsSection(setSec)}
    />
  );
  const footBar = (
    <div className="foot">
      <span className="dim" title={`${t("engineVersion")} ${server?.version ?? "—"}`}>
        {t("engineShort")} {server?.version ?? "—"}
      </span>
      <span className="dim foot-route" title={`${server?.provider ?? ""}:${server?.model ?? ""}`}>
        {server?.provider}:{server?.model}
      </span>
    </div>
  );
  const brandBar = (
    <div className="brand-cluster">
      <div className="brand">
        <HaraLogo size={30} /> <span className="wordmark">Hara</span>{" "}
        <span className="ver" title={t("desktopVersion")}>
          {desktopVersion || "…"}
        </span>
      </div>
      <SpaceSwitcher
        directory={spaceDirectory}
        locale={locale}
        switching={spaceSwitching}
        onSelect={(spaceId) => void switchSpace(spaceId)}
      />
      {phase === "ready" && clientRef.current?.supportsFeature("workspace.collaboration.v1") ? (
        <button type="button" className="workspace-collaboration-launch"
          onPointerEnter={() => warmModule(loadWorkspaceCollaboration())}
          onFocus={() => warmModule(loadWorkspaceCollaboration())}
          onClick={() => setCollaborationOpen(true)}>
          {locale === "zh" ? "開啟協作 Workspace →" : "Open collaboration Workspace →"}
        </button>
      ) : null}
    </div>
  );
  const clearArtifactSurface = () => {
    artifactOpenRequestRef.current += 1;
    setArtifactBusy("");
    setActiveArtifact(null);
    setActivePresentation(null);
    setPresentationPreviewHtml(null);
    setArtifactRevisions([]);
    setArtifactValidationReport(null);
    setArtifactExportReceipt(null);
  };
  const loadArtifactExtension = async (tab: ArtifactExtension | PresentationBrowserExtension) => {
    const client = clientRef.current;
    if (!client) return;
    const requestId = ++artifactOpenRequestRef.current;
    const owner = tab.owner;
    const ownerStillVisible = () => owner.place === "office"
      ? zoneRef.current === "office"
      : zoneRef.current === owner.place && activeRef.current === owner.sessionId;
    let nativePresentation = tab.type === "presentation-browser";
    setArtifactBusy("open");
    setErr("");
    try {
      const base = await client.getArtifact(owner.artifactId);
      nativePresentation = nativePresentation || isNativePresentation(base);
      const presentationRevisionId = owner.revisionId;
      const [revisionResult, list, presentationSurface] = await Promise.all([
        client.listArtifactRevisions(owner.artifactId),
        client.listArtifacts(),
        nativePresentation
          ? loadPresentationSurface(client, owner.artifactId, presentationRevisionId)
          : Promise.resolve(null),
      ]);
      if (
        requestId !== artifactOpenRequestRef.current
        || clientRef.current !== client
        || !ownerStillVisible()
      ) return;
      const presentation = presentationSurface?.details ?? null;
      const preview = presentationSurface?.preview ?? null;
      const resolved = presentation ?? base;
      setArtifacts(list ?? "old-server");
      setActiveArtifact(resolved);
      setActivePresentation(presentation);
      setPresentationPreviewHtml(preview?.html ?? null);
      setArtifactRevisions(revisionResult.revisions);
      setArtifactValidationReport(null);
      setArtifactExportReceipt(null);
      setExtensionDockState((state) => updateExtensionTab(state, tab.id, (current) => {
        if (current.type === "presentation-browser") {
          return {
            ...current,
            title: safeSurfaceTitle(
              `${resolved.artifact.title} · ${makeT(locale)("extensionBrowser")}`,
              makeT(locale)("extensionBrowser"),
            ),
            owner: {
              ...current.owner,
              revisionId: resolved.currentRevision.revisionId,
            },
          };
        }
        const sessionOwner = owner.place === "office"
          ? undefined
          : { place: owner.place, sessionId: owner.sessionId, cwd: owner.cwd };
        return {
          ...artifactExtensionFor(resolved, sessionOwner),
          mode: current.mode,
          ...(current.dirty ? { dirty: true } : {}),
        };
      }));
      if (presentation && owner.place !== "office") {
        push(owner.sessionId, (items) => [...items, {
          kind: "notice",
          text: presentationSurface?.recoveredLatest
            ? makeT(locale)("presentationReloadedLatest")
            : locale === "zh"
              ? "Desktop 已加载精确版本，演示文稿现在已在右侧打开。"
              : "Desktop loaded the exact revision. The presentation is now open on the right.",
        }]);
      }
    } catch (error: any) {
      if (requestId === artifactOpenRequestRef.current) {
        setErr(makeT(locale)(nativePresentation
          ? presentationErrorKey(error)
          : "artifactOpenFailed"));
      }
    } finally {
      if (requestId === artifactOpenRequestRef.current) setArtifactBusy("");
    }
  };
  const selectExtensionTab = (tabId: string) => {
    const tab = extensionDockState.tabs.find((candidate) => candidate.id === tabId);
    if (!tab) return;
    if (
      contextExtensionDock
      && contextExtensionDock.id !== tabId
      && contextExtensionDock.dirty
      && !window.confirm(locale === "zh"
        ? "当前标签有未保存的更改。要放弃这些更改并切换标签吗？"
        : "The current tab has unsaved changes. Discard them and switch tabs?")
    ) return;
    setExtensionDockState((state) => {
      const clean = contextExtensionDock?.dirty
        ? updateExtensionTab(state, contextExtensionDock.id, (current) => ({ ...current, dirty: false }))
        : state;
      return activateExtensionTab(clean, tabId);
    });
    revealExtensionItem(tab);
    if (tab.type === "artifact" || tab.type === "presentation-browser") {
      void loadArtifactExtension(tab);
      return;
    }
    clearArtifactSurface();
    setExtensionLoading(tab.type === "legacy-panel" || tab.type === "web-preview");
  };
  const closeDockTab = (tabId: string) => {
    const tab = extensionDockState.tabs.find((candidate) => candidate.id === tabId);
    if (!tab) return;
    if (tab.dirty && !window.confirm(locale === "zh" ? "此标签有未保存的更改，仍要关闭吗？" : "This tab has unsaved changes. Close it anyway?")) {
      return;
    }
    let next = closeExtensionTab(extensionDockState, tabId);
    let nextVisible: ExtensionDockItem | null = null;
    if (contextExtensionDock?.id === tabId && extensionContext) {
      const remaining = extensionTabsForContext(next, extensionContext);
      nextVisible = remaining[remaining.length - 1] ?? null;
      next = { ...next, activeId: nextVisible?.id ?? null };
    }
    setExtensionDockState(next);
    const closedContextKey = extensionItemContextKey(tab);
    if (!next.tabs.some((candidate) => extensionItemContextKey(candidate) === closedContextKey)) {
      setHiddenExtensionContexts((current) => {
        if (!current.has(closedContextKey)) return current;
        const cleaned = new Set(current);
        cleaned.delete(closedContextKey);
        return cleaned;
      });
    }
    if (nextVisible?.type === "artifact" || nextVisible?.type === "presentation-browser") {
      void loadArtifactExtension(nextVisible);
    } else if (
      (tab.type === "artifact" || tab.type === "presentation-browser")
      && contextExtensionDock?.id === tabId
    ) clearArtifactSurface();
  };
  const popOutVisualExtension = (item: LegacyPanelExtension | WebPreviewExtension) => {
    try {
      new WebviewWindow(`panel-${item.id}-${Date.now() % 100000}`, {
        url: item.url,
        title: `Hara — ${item.title}`,
        width: 1100,
        height: 780,
      });
      closeDockTab(item.id);
    } catch (error: any) {
      setErr(String(error?.message ?? error));
    }
  };
  const openWorkbenchTool = (tool: WorkbenchToolKind) => {
    const session = active ? sessions.find((candidate) => candidate.id === active) : null;
    const place = session ? sessionPlace(session) : null;
    if (!session || (place !== "chat" && place !== "projects") || zone !== place) return;
    const labels: Record<WorkbenchToolKind, string> = {
      agents: locale === "zh" ? "Agent 协作" : "Agent collaboration",
      terminal: t("extensionTerminal"),
      browser: t("extensionBrowser"),
      files: t("extensionFiles"),
    };
    const item: WorkbenchToolExtension = {
      type: "workbench-tool",
      tool,
      id: workbenchToolTabId(session.id, tool),
      title: labels[tool],
      surfaceKind: tool,
      owner: { place, sessionId: session.id, cwd: session.cwd },
      mode: "docked",
    };
    warmModule(Promise.all([
      loadExtensionDock(),
      tool === "agents" ? loadAgentCollaborationSurface() : loadWorkbenchToolSurface(),
    ]));
    setExtensionLoading(false);
    offerExtensionTab(item);
  };
  const openAgentConversation = async (
    agentRef: string,
    cwd: string,
  ): Promise<void> => {
    const directory = spaceDirectoryRef.current;
    const activeSpace = directory?.activeId ?? "personal";
    const target = latestAgentSession(
      sessionsRef.current.filter((session) => sessionSpaceId(session, directory) === activeSpace),
      cwd,
      agentRef,
    );
    const targetPlace = sessionPlace(target ?? { cwd, source: "interactive" });
    if ((targetPlace !== "chat" && targetPlace !== "projects") || !setZone(targetPlace)) return;
    let session = target;
    if (session) {
      await openSession(session.id);
    } else {
      const sessionId = await newSession(cwd, agentRef);
      session = sessionId
        ? sessionsRef.current.find((candidate) => candidate.id === sessionId)
        : undefined;
    }
    if (!session) return;
    await refreshAgentCatalog({ sessionId: session.id }).catch(() => {});
  };
  const openExtensionItem = (item: ExtensionDockAddKind) => openWorkbenchTool(item);
  const extensionContext: ExtensionContext | null = zone === "office"
    ? { place: "office" }
    : (zone === "chat" || zone === "projects")
      ? { place: zone, sessionId: active }
      : null;
  const contextExtensionTabs = extensionContext
    ? extensionTabsForContext(extensionDockState, extensionContext)
    : [];
  const contextExtensionDock = extensionContext
    ? activeExtensionTabForContext(extensionDockState, extensionContext)
    : null;
  const effectiveConversationDockMode = parentInteractionPending ? "docked" : approvalDockMode(contextExtensionDock?.mode ?? "docked", items, approvalClock);
  const activeExtensionContextKey = extensionContext
    ? extensionContextKey(extensionContext)
    : null;
  const contextExtensionScreenVisible = Boolean(
    contextExtensionDock
    && activeExtensionContextKey
    && !hiddenExtensionContexts.has(activeExtensionContextKey),
  );
  const setCurrentExtensionScreenVisible = (visible: boolean) => {
    if (!activeExtensionContextKey) return;
    setHiddenExtensionContexts((current) => {
      const hidden = current.has(activeExtensionContextKey);
      if (hidden === !visible) return current;
      const next = new Set(current);
      if (visible) next.delete(activeExtensionContextKey);
      else next.add(activeExtensionContextKey);
      return next;
    });
  };
  const toggleCurrentExtensionScreen = () => {
    if (!contextExtensionDock) return;
    setCurrentExtensionScreenVisible(!contextExtensionScreenVisible);
  };
  const panelExtension = contextExtensionDock?.type === "legacy-panel"
    ? contextExtensionDock
    : null;
  const webPreviewExtension = contextExtensionDock?.type === "web-preview"
    ? contextExtensionDock
    : null;
  const artifactExtension = contextExtensionDock?.type === "artifact"
    && activeArtifact?.artifact.artifactId === contextExtensionDock.owner.artifactId
      ? contextExtensionDock
      : null;
  const sessionArtifactExtension = contextExtensionDock?.type === "artifact"
    && contextExtensionDock.owner.place !== "office"
      ? contextExtensionDock
      : null;
  const presentationBrowserExtension = contextExtensionDock?.type === "presentation-browser"
    ? contextExtensionDock
    : null;
  const workbenchToolExtension = contextExtensionDock?.type === "workbench-tool"
    ? contextExtensionDock
    : null;
  const reviewExtension = contextExtensionDock?.type === "review"
    ? contextExtensionDock
    : null;
  const dockTabs = contextExtensionTabs.map((tab) => ({
    id: tab.id,
    title: tab.title,
    kind: tab.surfaceKind,
    dirty: tab.dirty,
  }));
  const extensionKindLabel = (kind: ExtensionSurfaceKind): string => {
    if (kind === "presentation") return t("artifactTypePresentation");
    if (kind === "spreadsheet") return t("artifactTypeSpreadsheet");
    if (kind === "document") return t("artifactTypeDocument");
    if (kind === "design") return t("extensionDesign");
    if (kind === "browser") return t("extensionBrowser");
    if (kind === "terminal") return t("extensionTerminal");
    if (kind === "files") return t("extensionFiles");
    if (kind === "agents") return locale === "zh" ? "Agent 协作" : "Agent collaboration";
    if (kind === "review") return t("extensionReview");
    return t("extensionCapability");
  };
  const extensionCopy = {
    extension: t("extensionScreen"),
    resize: t("extensionResize"),
    maximize: t("extensionMaximize"),
    restore: t("extensionRestore"),
    popOut: t("openInWindow"),
    hide: t("extensionHide"),
    close: t("extensionTabClose"),
    add: t("extensionAdd"),
  };
  const extensionAddItems = activeSession
    && (zone === "chat" || zone === "projects")
    && sessionPlace(activeSession) === zone
      ? [
        { id: "agents" as const, label: locale === "zh" ? "Agent 协作" : "Agent collaboration" },
        { id: "terminal" as const, label: t("extensionTerminal") },
        { id: "browser" as const, label: t("extensionBrowser") },
        { id: "files" as const, label: t("extensionFiles") },
      ]
    : [];
  const openBrowserFromTool = (item: WorkbenchToolExtension, address: string): string | null => {
    const preview = webPreviewExtensionFor(address, t("extensionBrowser"), item.owner);
    if (!preview) return t("extensionBrowserInvalid");
    setExtensionDockState((state) => upsertExtensionTab(closeExtensionTab(state, item.id), preview));
    revealExtensionItem(preview);
    setExtensionLoading(true);
    return null;
  };
  const composeFromExtension = (text: string) => {
    if (!active) return;
    setInput((current) => current.trim() ? `${current.trim()}\n${text}` : text);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const runCommandFromExtension = (command: string) => {
    if (!active) return;
    const prompt = locale === "zh"
      ? `请在当前项目终端运行下面的命令，遵循现有审批规则，并返回实际输出：\n\n\`\`\`sh\n${command}\n\`\`\``
      : `Run the following command in the current project terminal, following the existing approval policy, and return the actual output:\n\n\`\`\`sh\n${command}\n\`\`\``;
    void sendText(active, prompt).catch((error) => setErr(String(error?.message ?? error)));
  };
  const setExtensionMode = (itemId: string, mode: ExtensionDockMode) => {
    setExtensionDockState((state) => updateExtensionTab(
      state,
      itemId,
      (current) => ({ ...current, mode }),
    ));
  };
  const officeHomeSurface = activeSpaceId !== "personal" ? (
    <main className="office-home">
      <div className="autohint dim" role="status">{localResourceIsolationNotice}</div>
    </main>
  ) : (
    <Suspense
      fallback={(
        <main className="office-home" aria-busy="true">
          <p className="dim" role="status">{t("loading")}</p>
        </main>
      )}
    >
      <OfficeHome
        importing={artifactBusy === "import"}
        creating={assistantCreating}
        extensionCount={contextExtensionTabs.length}
        extensionVisible={contextExtensionScreenVisible}
        onImport={(kind) => void importArtifactFile(kind)}
        onCreatePresentation={(template) => void startPresentationWorkbench(template)}
        onToggleExtension={toggleCurrentExtensionScreen}
        copy={{
          eyebrow: t("officeEyebrow"),
          title: t("officeTitle"),
          description: t("officeDescription"),
          included: t("officeIncluded"),
          localFirst: t("officeLocalFirst"),
          importFile: t("importFile"),
          newPresentation: t("presentationNew"),
          creatingPresentation: t("presentationCreating"),
          importType: t("officeImportType"),
          importing: t("artifactImporting"),
          templatesTitle: t("presentationTemplatesTitle"),
          templatesHint: t("presentationTemplatesHint"),
          templatePitch: t("presentationTemplatePitch"),
          templatePitchHint: t("presentationTemplatePitchHint"),
          templateReport: t("presentationTemplateReport"),
          templateReportHint: t("presentationTemplateReportHint"),
          templateTechnical: t("presentationTemplateTechnical"),
          templateTechnicalHint: t("presentationTemplateTechnicalHint"),
          templateVisual: t("presentationTemplateVisual"),
          templateVisualHint: t("presentationTemplateVisualHint"),
          presentation: t("artifactTypePresentation"),
          presentationHint: t("officePresentationHint"),
          presentationFormats: t("officePresentationFormats"),
          spreadsheet: t("artifactTypeSpreadsheet"),
          spreadsheetHint: t("officeSpreadsheetHint"),
          spreadsheetFormats: t("officeSpreadsheetFormats"),
          document: t("artifactTypeDocument"),
          documentHint: t("officeDocumentHint"),
          documentFormats: t("officeDocumentFormats"),
          safetyTitle: t("officeSafetyTitle"),
          safetyHint: t("officeSafetyHint"),
          extensionScreen: t("extensionScreen"),
          extensionShow: t("extensionShow"),
          extensionHide: t("extensionHide"),
        }}
      />
    </Suspense>
  );
  const presentationEditorTabId = activePresentation
    && contextExtensionDock?.type === "artifact"
    && contextExtensionDock.owner.artifactId === activePresentation.artifact.artifactId
      ? contextExtensionDock.id
      : null;
  const artifactWorkbenchSurface = activePresentation ? (
    <Suspense
      fallback={(
        <main className="presentation-workbench" aria-busy="true">
          <p className="dim" role="status">{t("loading")}</p>
        </main>
      )}
    >
      <PresentationWorkbench
        details={activePresentation}
        previewHtml={presentationPreviewHtml}
        loading={artifactBusy === "open" || presentationPreviewHtml === null}
        saving={artifactBusy === "save"}
        verifying={artifactBusy === "verify"}
        exporting={artifactBusy === "export"}
        validationReport={artifactValidationReport}
        exportReceipt={artifactExportReceipt}
        onRenderDraft={renderActivePresentationDraft}
        onSave={saveActivePresentation}
        onDirtyChange={(dirty) => {
          if (!presentationEditorTabId) return;
          setExtensionDockState((state) => updateExtensionTab(
            state,
            presentationEditorTabId,
            (current) => current.dirty === dirty ? current : { ...current, dirty },
          ));
        }}
        onVerify={() => void verifyActiveArtifact()}
        onExport={(format) => void exportActiveArtifact(format)}
        onOpenBrowser={() => void openPresentationInBrowser()}
        onImportAnother={() => void importArtifactFile("presentation")}
        onChooseImage={choosePresentationImage}
        copy={{
          presenter: t("presentationPresenter"),
          exactPreview: t("presentationExactPreview"),
          loading: t("presentationPreviewLoading"),
          openBrowser: t("presentationOpenBrowser"),
          verify: t("artifactVerify"),
          verifying: t("artifactVerifying"),
          verified: t("artifactVerified"),
          exportPptx: t("presentationExportPptx"),
          exportHtml: t("presentationExportHtml"),
          exportJson: t("presentationExportJson"),
          exportPdf: t("presentationExportPdf"),
          exporting: t("artifactExporting"),
          importAnother: t("artifactImportAnother"),
          slides: t("presentationSlides"),
          local: t("artifactLocal"),
          browserPrint: t("presentationBrowserPrint"),
          noOverwrite: t("artifactNoOverwrite"),
          receipt: t("artifactExportReceipt"),
          edit: t("presentationEdit"),
          present: t("presentationPresent"),
          save: t("presentationSave"),
          saving: t("presentationSaving"),
          saved: t("presentationSaved"),
          unsaved: t("presentationUnsaved"),
          addSlide: t("presentationAddSlide"),
          duplicateSlide: t("presentationDuplicateSlide"),
          deleteSlide: t("presentationDeleteSlide"),
          moveUp: t("presentationMoveUp"),
          moveDown: t("presentationMoveDown"),
          deckTitle: t("presentationDeckTitle"),
          theme: t("presentationTheme"),
          themeEditorial: t("presentationThemeEditorial"),
          themeMidnight: t("presentationThemeMidnight"),
          themeSignal: t("presentationThemeSignal"),
          themeCalm: t("presentationThemeCalm"),
          template: t("presentationTemplate"),
          templatePitch: t("presentationTemplatePitch"),
          templateReport: t("presentationTemplateReport"),
          templateTechnical: t("presentationTemplateTechnical"),
          templateVisual: t("presentationTemplateVisual"),
          takeaway: t("presentationTakeaway"),
          claim: t("presentationClaim"),
          notes: t("presentationNotes"),
          inspector: t("presentationInspector"),
          inspectorShow: t("presentationInspectorShow"),
          inspectorHide: t("presentationInspectorHide"),
          blocks: t("presentationBlocks"),
          addBlock: t("presentationAddBlock"),
          deleteBlock: t("presentationDeleteBlock"),
          blockType: t("presentationBlockType"),
          content: t("presentationContent"),
          chooseImage: t("presentationChooseImage"),
          imageAlt: t("presentationImageAlt"),
          chartType: t("presentationChartType"),
          chartTitle: t("presentationChartTitle"),
          chartCategories: t("presentationChartCategories"),
          chartSeries: t("presentationChartSeries"),
          chartValues: t("presentationChartValues"),
          addSeries: t("presentationChartAddSeries"),
          removeSeries: t("presentationChartRemoveSeries"),
          applyJson: t("presentationApplyJson"),
          invalidJson: t("presentationInvalidJson"),
          previewError: t("presentationPreviewError"),
          previewFrameLabel: t("presentationPreviewFrameLabel"),
          layoutIssueCount: t("presentationLayoutIssueCount"),
          layoutIssueImpact: t("presentationLayoutIssueImpact"),
          layoutIssuePage: t("presentationLayoutIssuePage"),
          layoutIssueLocate: t("presentationLayoutIssueLocate"),
          layoutIssueTechnicalDetails: t("presentationLayoutIssueTechnicalDetails"),
          layoutIssueUnknown: t("presentationLayoutIssueUnknown"),
          layoutIssueContentOverflow: t("presentationLayoutIssueContentOverflow"),
          layoutIssueTitleOverlap: t("presentationLayoutIssueTitleOverlap"),
          layoutIssueFooterOverlap: t("presentationLayoutIssueFooterOverlap"),
          layoutIssueSafeArea: t("presentationLayoutIssueSafeArea"),
          layoutIssueBlockOverlap: t("presentationLayoutIssueBlockOverlap"),
          layoutIssueStructureMissing: t("presentationLayoutIssueStructureMissing"),
          qualityIssueCount: t("presentationQualityIssueCount"),
          qualityIssueImpact: t("presentationQualityIssueImpact"),
          qualityIssueDuplicateMessage: t("presentationQualityIssueDuplicateMessage"),
          qualityIssueRepeatedTitle: t("presentationQualityIssueRepeatedTitle"),
          qualityIssueGenericHeading: t("presentationQualityIssueGenericHeading"),
          qualityIssueRedundantHeading: t("presentationQualityIssueRedundantHeading"),
          qualityIssueDuplicateBody: t("presentationQualityIssueDuplicateBody"),
          qualityIssueRepetitiveComposition: t("presentationQualityIssueRepetitiveComposition"),
          qualityIssueVisualMonotony: t("presentationQualityIssueVisualMonotony"),
          qualityFixDuplicateMessage: t("presentationQualityFixDuplicateMessage"),
          qualityFixRepeatedTitle: t("presentationQualityFixRepeatedTitle"),
          qualityFixGenericHeading: t("presentationQualityFixGenericHeading"),
          qualityFixRedundantHeading: t("presentationQualityFixRedundantHeading"),
          qualityFixDuplicateBody: t("presentationQualityFixDuplicateBody"),
          qualityFixRepetitiveComposition: t("presentationQualityFixRepetitiveComposition"),
          qualityFixVisualMonotony: t("presentationQualityFixVisualMonotony"),
        }}
      />
    </Suspense>
  ) : activeArtifact ? (
    <Suspense
      fallback={(
        <main className={`artifact-workbench${artifactExtension?.mode === "docked" ? " is-embedded" : ""}`} aria-busy="true">
          <p className="dim" role="status">{t("loading")}</p>
        </main>
      )}
    >
      <ArtifactWorkbench
        embedded={artifactExtension?.mode === "docked"}
        details={activeArtifact}
        revisions={artifactRevisions}
        verifying={artifactBusy === "verify"}
        exporting={artifactBusy === "export"}
        validationReport={artifactValidationReport}
        exportReceipt={artifactExportReceipt}
        onVerify={() => void verifyActiveArtifact()}
        onExport={() => void exportActiveArtifact()}
        onImportAnother={() => void importArtifactFile()}
        copy={{
          workbench: t("artifactWorkbench"),
          local: t("artifactLocal"),
          safeImport: t("artifactSafeImport"),
          safeImportHint: t("artifactSafeImportHint"),
          previewPending: t("artifactPreviewPending"),
          verify: t("artifactVerify"),
          verifying: t("artifactVerifying"),
          verified: t("artifactVerified"),
          unverified: t("artifactUnverified"),
          validationReport: t("artifactValidationReport"),
          export: t("artifactExport"),
          exporting: t("artifactExporting"),
          exported: t("artifactExported"),
          exportReceipt: t("artifactExportReceipt"),
          roundtrip: t("artifactRoundtrip"),
          noOverwrite: t("artifactNoOverwrite"),
          importAnother: t("artifactImportAnother"),
          currentVersion: t("artifactCurrentVersion"),
          fileType: t("artifactFileType"),
          size: t("artifactSize"),
          integrity: t("artifactIntegrity"),
          history: t("artifactHistory"),
          nextStage: t("artifactNextStage"),
          nextStageHint: t("artifactNextStageHint"),
          typePresentation: t("artifactTypePresentation"),
          typeSpreadsheet: t("artifactTypeSpreadsheet"),
          typeDocument: t("artifactTypeDocument"),
        }}
      />
    </Suspense>
  ) : null;
  const presentationBrowserSurface = presentationBrowserExtension
    && activePresentation?.artifact.artifactId === presentationBrowserExtension.owner.artifactId
    && activePresentation.currentRevision.revisionId === presentationBrowserExtension.owner.revisionId
    && presentationPreviewHtml
      ? (
        <Suspense fallback={<div className="center dim" role="status">{t("loading")}</div>}>
          <EmbeddedBrowserSurface
            title={activePresentation.artifact.title}
            artifactId={presentationBrowserExtension.owner.artifactId}
            revisionId={presentationBrowserExtension.owner.revisionId}
            html={presentationPreviewHtml}
            copy={{
              browser: t("extensionBrowser"),
              local: t("artifactLocal"),
              reload: t("extensionBrowserReload"),
            }}
          />
        </Suspense>
      )
      : null;
  const officeExtension = contextExtensionDock?.owner.place === "office"
    ? contextExtensionDock
    : null;
  const officeExtensionSurface = officeExtension?.type === "artifact"
    ? artifactWorkbenchSurface
    : officeExtension?.type === "presentation-browser"
      ? presentationBrowserSurface
      : null;
  const updateNoticeVersion = pendingDesktopUpdateRef.current?.version || updAvail;
  const updatePercent = updateProgress?.total
    ? Math.min(100, Math.round((updateProgress.downloaded / updateProgress.total) * 100))
    : null;
  const showUpdateNotice =
    updatesAllowed && updateNoticeVisible &&
    (Boolean(updateNoticeVersion) || updating || updateReady || updateTone === "error" || Boolean(legacyResultTitle));
  const desktopUpdateNotice = showUpdateNotice ? (
    <section
      className={`desktop-update-notice ${settingsOpen || collaborationOpen ? "is-inline" : ""} ${updateTone === "error" ? "is-error" : updateReady ? "is-ready" : ""}`}
      aria-labelledby="desktop-update-notice-title"
    >
      <div className="desktop-update-seal" aria-hidden="true">
        ↑
      </div>
      <div className="desktop-update-copy">
        <div className="desktop-update-meta">
          <span>{t("desktopUpdateLabel")}</span>
          {updateNoticeVersion && <b>v{updateNoticeVersion}</b>}
        </div>
        <div role={updateTone === "error" ? "alert" : "status"}><strong id="desktop-update-notice-title">
          {updateReady
            ? t("updateReadyTitle")
            : legacyResultTitle || (updating
              ? t("updateDownloadingTitle")
              : updateTone === "error"
                ? t("updateFailedTitle")
                : t("updateNoticeTitle"))}
        </strong>
        <p>
          {updateReady
            ? t("updateNoticeReadyBody")
            : legacyResultTitle ? legacyResultDetail : updating
              ? t("updateDownloadingBody")
              : updateTone === "error"
                ? `${t("updateFailureHint")}${upd ? ` ${upd}` : ""}`
                : t("updateNoticeBody")}
        </p></div>
        {updating && (
          <div
            className={`desktop-update-progress ${updatePercent === null ? "indeterminate" : ""}`}
            role="progressbar"
            aria-label={t("updateProgressLabel")}
            aria-valuemin={0}
            aria-valuemax={100}
            {...(updatePercent === null ? {} : { "aria-valuenow": updatePercent })}
          >
            <span style={{ width: updatePercent === null ? "32%" : `${updatePercent}%` }} />
          </div>
        )}
        {upd && (updateReady || updateTone === "warning") && (
          <small className="desktop-update-status">{upd}</small>
        )}
        <div className="desktop-update-actions">
          {updateReady ? (
            <button type="button" disabled={updating} onClick={() => void restartForUpdate()}>
              {t("restartNow")}
            </button>
          ) : updateTone === "error" ? (
            <button type="button" disabled={updating} onClick={() => void checkLegacyDesktopUpdate()}>
              {t("updateRetry")}
            </button>
          ) : !updating && !legacyChecking && Boolean(updAvail) ? (
            <button type="button" onClick={() => void downloadDesktopUpdate()}>
              {t("updateNow")}
            </button>
          ) : null}
          {!updating && (
            <button type="button" className="ghost" onClick={deferDesktopUpdate}>
              {t(updAvail && updateTone !== "error" && !legacyChecking ? "updateLater" : "ws.updates.dismiss")}
            </button>
          )}
          {!settingsOpen ? <button type="button" className="linky" onClick={openDesktopUpdateSettings}>
            {t("updateDetails")}
          </button> : null}
        </div>
      </div>
    </section>
  ) : null;
  const externalSessionCenterSurface = (
    <ExternalSessionCenter
      key={`${activeSpaceId}:${spaceSwitchRequestRef.current}:${server?.pid ?? "none"}`}
      allowStandaloneLaunch={false}
      sources={externalSources}
      sessions={externalSessions}
      selected={selectedExternalSession}
      selectedSourceId={externalSessionSourceId}
      transcript={externalTranscript?.session.id === selectedExternalSession?.id ? externalTranscript : null}
      activity={selectedExternalSession ? externalSessionActivity[selectedExternalSession.id] ?? [] : []}
      approval={selectedExternalSession ? externalSessionApprovals[selectedExternalSession.id] ?? null : null}
      questions={activeSpaceId === "personal" && selectedExternalSession && supportsExternalUserQuestions(clientRef.current)
        ? Object.values(externalQuestions).filter((entry) => entry.request.parentSessionId === undefined && entry.request.sessionId === selectedExternalSession.id)
        : []}
      loading={externalSessionsLoading}
      transcriptLoading={externalTranscriptLoading}
      actionBusy={selectedExternalSession ? externalSessionActions[selectedExternalSession.id] ?? "" : ""}
      creatingKind={externalSessionCreatingKind}
      error={externalSessionsError}
      actionError={selectedExternalSession
        ? externalSessionActionErrors[selectedExternalSession.id] ?? ""
        : externalSessionActionError}
      personal={activeSpaceId === "personal"}
      locale={locale}
      onRefresh={refreshExternalSessions}
      onBack={() => setWorkbenchInboxTarget(null)}
      onSelectSource={selectExternalSessionSource}
      onCreate={createRuntimeExternalSession}
      onResume={resumeSelectedExternalSession}
      onSubmit={submitSelectedExternalSession}
      onSteer={steerSelectedExternalSession}
      onInterrupt={interruptSelectedExternalSession}
      onRemove={removeSelectedExternalSession}
      onApproval={answerExternalSessionApproval}
      onQuestionReply={answerExternalQuestion}
      onReadTerminal={readSelectedExternalTerminal}
      terminalStreaming={clientRef.current?.supportsFeature("external.sessions.terminal-stream.v2") === true}
      onAttachTerminal={attachSelectedExternalTerminal}
      onTerminalRawInput={sendSelectedExternalTerminalRawInput}
      onTerminalResize={resizeSelectedExternalTerminal}
      onTerminalScroll={scrollSelectedExternalTerminal}
      onTerminalHandoffReady={acknowledgeSelectedExternalTerminalHandoff}
      onTerminalRelease={releaseSelectedExternalTerminal}
      subscribeTerminal={subscribeSelectedExternalTerminal}
      copy={{
        eyebrow: t("externalSessionsEyebrow"),
        title: t("externalSessionsTitle"),
        description: t("externalSessionsDescription"),
        refresh: t("externalSessionsRefresh"),
        refreshing: t("externalSessionsRefreshing"),
        unavailableTitle: t("externalSessionsUnavailableTitle"),
        unavailableBody: t("externalSessionsUnavailableBody"),
        sources: t("externalSessionsSources"),
        engineSources: t("externalSessionsEngineSources"),
        terminalSources: t("externalSessionsTerminalSources"),
        managedTerminal: t("externalSessionsManagedTerminal"),
        sessions: t("externalSessionsCount"),
        safeBridge: t("externalSessionsSafeBridge"),
        metadataOnly: t("externalSessionsMetadataOnly"),
        metadataOnlyBody: t("externalSessionsMetadataOnlyBody"),
        personalOnly: t("externalSessionsPersonalOnly"),
        personalOnlyBody: t("externalSessionsPersonalOnlyBody"),
        resumeFirst: t("externalSessionsResumeFirst"),
        resumeFirstBody: t("externalSessionsResumeFirstBody"),
        selectedEyebrow: t("externalSessionsSelectedEyebrow"),
        workspace: t("externalSessionsWorkspace"),
        source: t("externalSessionsSource"),
        origin: t("externalSessionsOrigin"),
        updated: t("externalSessionsUpdated"),
        state: t("externalSessionsState"),
        protectionTitle: t("externalSessionsProtectionTitle"),
        protectionBody: t("externalSessionsProtectionBody"),
        nextStage: t("externalSessionsNextStage"),
        nextStageBody: t("externalSessionsNextStageBody"),
        noSelectionTitle: t("externalSessionsNoSelectionTitle"),
        noSelectionBody: t("externalSessionsNoSelectionBody"),
        back: t("externalSessionsBack"),
        transcript: t("externalSessionsTranscript"),
        loadingTranscript: t("externalSessionsLoadingTranscript"),
        noMessages: t("externalSessionsNoMessages"),
        readOnlyTitle: t("externalSessionsReadOnlyTitle"),
        readOnlyBody: t("externalSessionsReadOnlyBody"),
        authenticationRequiredTitle: t("externalSessionsAuthenticationRequiredTitle"),
        authenticationRequiredBody: t("externalSessionsAuthenticationRequiredBody"),
        authenticationRetry: t("externalSessionsAuthenticationRetry"),
        writableTitle: t("externalSessionsWritableTitle"),
        writableBody: t("externalSessionsWritableBody"),
        liveCodexTitle: t("externalSessionsLiveCodexTitle"),
        liveCodexBody: t("externalSessionsLiveCodexBody"),
        liveClaudeTitle: t("externalSessionsLiveClaudeTitle"),
        liveClaudeBody: t("externalSessionsLiveClaudeBody"),
        followUpTitle: t("externalSessionsFollowUpTitle"),
        followUpBody: t("externalSessionsFollowUpBody"),
        waitTitle: t("externalSessionsWaitTitle"),
        waitBody: t("externalSessionsWaitBody"),
        followUpPlaceholder: t("externalSessionsFollowUpPlaceholder"),
        followUpSend: t("externalSessionsFollowUpSend"),
        modeHistory: t("externalSessionsModeHistory"),
        modeManaged: t("externalSessionsModeManaged"),
        modeLive: t("externalSessionsModeLive"),
        resume: t("externalSessionsResume"),
        resuming: t("externalSessionsResuming"),
        composerPlaceholder: t("externalSessionsComposerPlaceholder"),
        send: t("externalSessionsSend"),
        stop: t("externalSessionsStop"),
        remove: t("externalSessionsRemove"),
        removing: t("externalSessionsRemoving"),
        startAnother: t("externalSessionsStartAnother"),
        terminalUnavailableTitle: t("externalSessionsTerminalUnavailableTitle"),
        terminalUnavailableBody: t("externalSessionsTerminalUnavailableBody"),
        approve: t("externalSessionsApprove"),
        alwaysApprove: t("externalSessionsAlwaysApprove"),
        deny: t("externalSessionsDeny"),
        you: t("externalSessionsYou"),
        assistant: t("externalSessionsAssistant"),
        system: t("externalSessionsSystem"),
        copyResponse: t("copyResponse"),
        copied: t("taskCopied"),
        copyFailed: t("copyFailed"),
        runtimeTitle: t("externalSessionsRuntimeTitle"),
        runtimeBody: t("externalSessionsRuntimeBody"),
        runtimeCodex: t("externalSessionsRuntimeCodex"),
        runtimeClaude: t("externalSessionsRuntimeClaude"),
        runtimeCreating: t("externalSessionsRuntimeCreating"),
        runtimeEngine: t("externalSessionsRuntimeEngine"),
        runtimeModel: t("externalSessionsRuntimeModel"),
        runtimeModelPlaceholder: t("externalSessionsRuntimeModelPlaceholder"),
        runtimeEffort: t("externalSessionsRuntimeEffort"),
        runtimeWorkMode: t("externalSessionsRuntimeWorkMode"),
        runtimeFast: t("externalSessionsRuntimeFast"),
        runtimeStart: t("externalSessionsRuntimeStart"),
        runtimeDefault: t("externalSessionsRuntimeDefault"),
        runtimeCodexWork: t("externalSessionsRuntimeCodexWork"),
        runtimeCodexPlan: t("externalSessionsRuntimeCodexPlan"),
        runtimeClaudeWork: t("externalSessionsRuntimeClaudeWork"),
        runtimeClaudePlan: t("externalSessionsRuntimeClaudePlan"),
        runtimeClaudeManual: t("externalSessionsRuntimeClaudeManual"),
        runtimeClaudeAuto: t("externalSessionsRuntimeClaudeAuto"),
        runtimeClaudeDontAsk: t("externalSessionsRuntimeClaudeDontAsk"),
        detailsView: t("externalSessionsDetailsView"),
        terminalView: t("externalSessionsTerminalView"),
        terminalTitle: t("externalSessionsTerminalTitle"),
        terminalBody: t("externalSessionsTerminalBody"),
        terminalEmpty: t("externalSessionsTerminalEmpty"),
        terminalPlaceholder: t("externalSessionsTerminalPlaceholder"),
        terminalSend: t("externalSessionsTerminalSend"),
        terminalRefresh: t("externalSessionsTerminalRefresh"),
        terminalLocalOnly: t("externalSessionsTerminalLocalOnly"),
        terminalKeyHelp: t("externalSessionsTerminalKeyHelp"),
        terminalKeyConfirm: t("externalSessionsTerminalKeyConfirm"),
        terminalKeyCancel: t("externalSessionsTerminalKeyCancel"),
        terminalKeyUp: t("externalSessionsTerminalKeyUp"),
        terminalKeyDown: t("externalSessionsTerminalKeyDown"),
        terminalKeySwitch: t("externalSessionsTerminalKeySwitch"),
        terminalKeyInterrupt: t("externalSessionsTerminalKeyInterrupt"),
        terminalKeySent: t("externalSessionsTerminalKeySent"),
        terminalInterruptSent: t("externalSessionsTerminalInterruptSent"),
        sourceStates: {
          ready: t("externalSourceReady"),
          adapter_required: t("externalSourceAdapterRequired"),
          not_installed: t("externalSourceNotInstalled"),
          error: t("externalSourceError"),
        },
        sessionStates: {
          stored: t("externalStateStored"),
          idle: t("externalStateIdle"),
          working: t("externalStateWorking"),
          waiting: t("externalStateWaiting"),
          error: t("externalStateError"),
          unknown: t("externalStateUnknown"),
        },
      }}
    />
  );

  if (collaborationOpen) return (
    <>{desktopUpdateNotice}<Suspense fallback={<div role="status">{t("loading")}</div>}>
      {phase === "ready" && clientRef.current ? <WorkspaceCollaboration
        client={clientRef.current}
        locale={locale}
        onClose={() => setCollaborationOpen(false)}
        onSignIn={() => { setCollaborationOpen(false); setZone("settings"); setSetSec("mobile"); }}
      /> : <div role="alert">
        <p>{locale === "zh" ? "本機引擎連線中斷，協作內容已隱藏。" : "Core disconnected. Collaboration content is hidden."}</p>
        <button type="button" onClick={() => setCollaborationOpen(false)}>{locale === "zh" ? "返回" : "Back"}</button>
      </div>}
    </Suspense></>
  );

  return (
    <div className={`app conversation-first${zone === "chat" && workbenchInboxMode === "agents" && active ? " has-active-conversation" : ""}${zone === "chat" && workbenchInboxMode === "agents" && (!active || contactDirectoryOpen) ? " is-contact-directory" : ""}`}>
      {rail}
      {spaceSwitching ? (
        <div className="space-switch-shield" role="status" aria-live="polite" aria-busy="true">
          <HaraLogo size={24} />
          <strong>{locale === "zh" ? "正在切换空间…" : "Switching Space…"}</strong>
          <span>{locale === "zh" ? "正在加载对应公司的会话、Agent 与模型权限" : "Loading this company's conversations, Agents, and model permissions"}</span>
        </div>
      ) : null}
      {engineRestartInterlockOpen && (
        <EngineRestartBlocker
          tasks={engineBlockingTasks}
          stoppingSessionId={engineStoppingSessionId}
          copy={{
            eyebrow: t("engineRestartTaskEyebrow"),
            blockedOne: t("engineRestartBlockedOne"),
            blockedMany: t("engineRestartBlockedMany"),
            blockedHint: t("engineRestartBlockedHint"),
            readyTitle: t("engineRestartTasksFinishedTitle"),
            readyHint: t("engineRestartTasksFinishedHint"),
            viewTask: t("engineRestartViewTask"),
            stopTask: t("engineRestartStopTask"),
            stoppingTask: t("engineTaskStopping"),
            restart: t("engineRestartNow"),
            dismiss: t("engineRestartDismiss"),
          }}
          onViewTask={(sessionId) => void viewEngineBlockingTask(sessionId)}
          onStopTask={(sessionId) => void stopEngineBlockingTask(sessionId)}
          onRestart={() => void restartBundledEngine()}
          onDismiss={() => setEngineRestartInterlockOpen(false)}
        />
      )}
      {err && !engineRestartInterlockOpen && (
        <div className="ready-error" role="alert">
          <span>{err}</span>
          <button
            className="ghost"
            aria-label={locale === "zh" ? "关闭错误提示" : "Dismiss error"}
            onClick={() => setErr("")}
          >
            <IconClose size={16} />
          </button>
        </div>
      )}
      {!err && !engineRestartInterlockOpen && server?.version && engineVersionNeedsAttention && (
        <section className="engine-version-alert" role="alert" aria-live="polite">
          <div>
            <strong>{t("engineMismatchBannerTitle")}</strong>
            <span>
              {t("engineMismatchBannerHint")} {server.version} → {BUNDLED_ENGINE_VERSION}
            </span>
          </div>
          <button
            type="button"
            disabled={engineRestarting}
            title={engineBlockingTasks.length > 0 ? t("engineRestartReviewTasks") : undefined}
            onClick={() => void restartBundledEngine()}
          >
            {engineRestarting
              ? t("engineRestarting")
              : engineBlockingTasks.length > 0
                ? t("engineRestartReviewTasks")
                : t("engineRestartNow")}
          </button>
        </section>
      )}
      {!settingsOpen ? desktopUpdateNotice : null}

      {/* ── context list (switches with the rail) ── */}
      {(zone === "chat" || zone === "projects") && (
        <aside className="sidebar workbench-sidebar">
          {brandBar}
          {selectedInboxAgent || selectedInboxProject || selectedExternalSession ? (
            <header className="inbox-detail-header">
              <button
                type="button"
                className="inbox-back"
                title={t("inboxBack")}
                aria-label={t("inboxBack")}
                onClick={() => {
                  setWorkbenchInboxTarget(null);
                  setQ("");
                }}
              >
                <IconBack size={18} />
              </button>
              {selectedInboxAgent ? (
                <AgentPortrait
                  agentRef={selectedInboxAgent.ref}
                  name={selectedInboxAgent.name}
                  identity={selectedInboxAgent.identity}
                  systemRole={selectedInboxAgent.systemRole}
                  size="medium"
                  state={inboxSessionsForAgent(spaceSessions, selectedInboxAgent.ref).some((session) => busy[session.id])
                    ? "working"
                    : "idle"}
                />
              ) : selectedExternalSession ? (
                <span className={`external-inbox-avatar is-${selectedExternalSession.sourceId}`} aria-hidden>
                  {externalSourceMark(selectedExternalSession.sourceId)}
                </span>
              ) : (
                <span className="inbox-project-avatar" aria-hidden><IconFolder size={21} /></span>
              )}
              <span className="inbox-detail-copy">
                <strong>{selectedInboxAgent
                  ? agentDisplayName(selectedInboxAgent)
                  : selectedExternalSession?.title ?? basename(selectedInboxProject?.[0] ?? "")}</strong>
                <small>
                  {selectedInboxAgent
                    ? <>{isRootAgent(selectedInboxAgent) ? (locale === "zh" ? "主理 Agent · " : "Main Agent · ") : null}{agentPublicTitle(selectedInboxAgent)}{" · "}{selectedInboxSessionTotal} {locale === "zh" ? "段对话记录" : "conversations"}</>
                    : selectedExternalSession
                      ? <>{selectedExternalSession.workspaceName}{" · "}{externalSessionStateLabel(selectedExternalSession.state)}</>
                      : <>{selectedInboxProject?.[0]}{" · "}{selectedInboxSessionTotal} {t("inboxConversations")}</>}
                </small>
              </span>
              {selectedInboxAgent ? (
                <button
                  type="button"
                  className="inbox-agent-profile"
                  title={locale === "zh" ? "同事详情与历史" : "Colleague details and history"}
                  aria-label={locale === "zh" ? "同事名片" : "Colleague profile"}
                  onClick={() => openAgentDetails(selectedInboxAgent.ref)}
                >
                  <IconEdit size={15} />
                </button>
              ) : null}
            </header>
          ) : (
            <>
            <div className="workbench-inbox-heading">
              <strong><IconUsers size={16} /> {workbenchInboxMode === "external" ? t("codingRecoveryTitle")
                : workbenchInboxMode === "deliverables" ? t("inboxDeliverables")
                : workbenchInboxMode === "projects" ? t("inboxProjectDirectory") : t("inboxAgents")}</strong>
              {workbenchInboxMode !== "agents" ? (
                <button type="button" className="linky" onClick={returnToAgentDirectory}>
                  <IconBack size={14} /> {t("codingRecoveryBack")}
                </button>
              ) : (
                <span title={locale === "zh" ? "同事人数；Hara 主理同事不计入" : "Colleague count; Hara's coordinator is not counted"}>{visibleHiredAgentCount}</span>
              )}
            </div>
            </>
          )}
          <div className={`workbench-sidebar-actions ${workbenchInboxMode !== "agents" && !selectedInboxAgent ? "is-single" : ""}`}>
            {(selectedInboxAgent || workbenchInboxMode === "agents") && !selectedExternalSession && !selectedInboxProject ? (
              <NewConversationMenu agents={availableAgents} locale={locale} busy={sessionCreating || assistantCreating}
                canCreateAgent={activeSpaceId === "personal" && agentCreateReady}
                onCreateAgent={guidedAgentCreateReady ? () => void startAgentCreation() : undefined}
                onConfigureAgent={openCustomRecruitment}
                onSelectAgent={(agentRef) => {
                  const agent = availableAgents.find((candidate) => candidate.ref === agentRef);
                  const latest = sortInboxSessions(inboxSessionsForAgent(spaceSessions, agentRef))[0];
                  const targetCwd = latest?.cwd || agent?.home || server?.cwd || "";
                  setWorkbenchInboxTarget(null); setContactDirectoryOpen(false); setQ("");
                  if (targetCwd) void openAgentConversation(agentRef, targetCwd);
                }}
                onNewTopic={selectedInboxAgent || activeAgent ? () => {
                  const agent = selectedInboxAgent ?? activeAgent;
                  if (!agent) return;
                  const targetCwd = agent.home || activeSession?.cwd
                    || (home ? `${home}/.hara/workspace` : "") || server?.cwd || "";
                  const targetPlace = sessionPlace({ cwd: targetCwd, source: "interactive" });
                  if (targetCwd && (targetPlace === "chat" || targetPlace === "projects") && setZone(targetPlace)) {
                    setContactDirectoryOpen(false);
                    void newSession(targetCwd, agent.ref);
                  }
                } : undefined} />
            ) : selectedExternalSession ? (
              <button className="new withicon" disabled={externalSessionsLoading} onClick={refreshExternalSessions}>
                <span className="new-conversation-plus" aria-hidden><IconRefresh size={15} /></span>
                {externalSessionsLoading ? t("externalSessionsRefreshing") : t("externalSessionsRefresh")}
              </button>
            ) : selectedInboxProject ? (
              <button
                className="new withicon"
                disabled={sessionCreating}
                onClick={() => {
                  if (!setZone("projects")) return;
                  void newSession(selectedInboxProject[0]);
                }}
              >
                <span className="new-conversation-plus" aria-hidden><IconPlus size={15} /></span>
                {sessionCreating ? t("startingConversation") : t("newHere")}
              </button>
            ) : workbenchInboxMode === "deliverables" ? (
              <button
                className="new withicon"
                disabled={Boolean(artifactBusy) || activeSpaceId !== "personal"}
                onClick={() => void importDeliverableIntoWorkbench()}
              >
                <span className="new-conversation-plus" aria-hidden><IconPlus size={15} /></span>
                {artifactBusy === "import" ? t("artifactImporting") : t("openDeliverable")}
              </button>
            ) : workbenchInboxMode === "external" ? (
              <button className="new withicon" disabled={externalSessionsLoading} onClick={refreshExternalSessions}>
                <span className="new-conversation-plus" aria-hidden><IconRefresh size={15} /></span>
                {externalSessionsLoading ? t("externalSessionsRefreshing") : t("externalSessionsRefresh")}
              </button>
            ) : (
              <button className="new withicon" onClick={() => void openProject()}>
                <span className="new-conversation-plus" aria-hidden><IconPlus size={15} /></span>
                {locale === "zh" ? "关联工作区" : "Connect workspace"}
              </button>
            )}
          </div>
          {searchBox}
          <div
            className="sessions workbench-inbox"
            key={`${workbenchInboxMode}:${workbenchInboxTarget?.kind ?? "root"}:${workbenchInboxTarget?.id ?? ""}`}
            aria-label={workbenchInboxMode === "agents"
              ? t("inboxAgentDirectory")
              : workbenchInboxMode === "external"
                ? t("inboxExternalDirectory")
                : workbenchInboxMode === "deliverables"
                  ? t("inboxDeliverableDirectory")
                  : t("inboxProjectDirectory")}
          >
            {selectedExternalSession ? (
              <div className="external-inbox-selected">
                <span className={`external-inbox-avatar is-${selectedExternalSession.sourceId}`} aria-hidden>
                  {externalSourceMark(selectedExternalSession.sourceId)}
                </span>
                <strong>{selectedExternalSession.title}</strong>
                <small>{selectedExternalSession.workspaceName}</small>
                <b className={`is-${selectedExternalSession.state}`}>{externalSessionStateLabel(selectedExternalSession.state)}</b>
              </div>
            ) : selectedInboxAgent || selectedInboxProject ? (
              selectedInboxSessions.length ? selectedInboxSessions.map((session) => (
                sessRow(session, selectedInboxAgent ? "agent" : "project")
              )) : (
                <div className="inbox-empty">
                  <span aria-hidden>✦</span>
                  <strong>{t("inboxNoConversation")}</strong>
                  <small>{q ? t("inboxNoSearchResults") : t("inboxStartHint")}</small>
                </div>
              )
            ) : workbenchInboxMode === "deliverables" ? (
              activeSpaceId !== "personal" ? (
                <div className="inbox-empty">
                  <span aria-hidden>◇</span>
                  <strong>{t("inboxDeliverablesPersonalTitle")}</strong>
                  <small>{t("inboxDeliverablesPersonalHint")}</small>
                </div>
              ) : artifacts === "old-server" ? (
                <div className="inbox-empty"><small>{t("artifactNeedsUpdate")}</small></div>
              ) : artifacts === null ? (
                <div className="inbox-empty"><small>{t("loading")}</small></div>
              ) : visibleDeliverables.length ? (
                <>
                  {visibleDeliverables.map((artifact) => (
                    <button
                      type="button"
                      className={`artifact-sidebar-card inbox-deliverable-card${activeArtifact?.artifact.artifactId === artifact.artifactId ? " on" : ""}`}
                      key={artifact.artifactId}
                      onClick={() => void openDeliverableInWorkbench(artifact.artifactId)}
                      title={artifact.title}
                    >
                      <span className={`artifact-sidebar-mark ${artifact.kind}`} aria-hidden />
                      <span className="artifact-sidebar-copy">
                        <strong>{artifact.title}</strong>
                        <small>
                          {artifact.kind === "presentation"
                            ? t("artifactTypePresentation")
                            : artifact.kind === "spreadsheet"
                              ? t("artifactTypeSpreadsheet")
                              : t("artifactTypeDocument")}
                          {" · "}{artifact.extension.toUpperCase().slice(1)}
                        </small>
                      </span>
                    </button>
                  ))}
                  {artifacts.invalid > 0 ? (
                    <div className="artifact-sidebar-empty" role="alert">{t("artifactNeedsRepair")}</div>
                  ) : null}
                </>
              ) : (
                <div className="inbox-empty">
                  <span aria-hidden>◇</span>
                  <strong>{q ? t("inboxNoSearchResults") : t("inboxDeliverablesEmpty")}</strong>
                  {!q ? <small>{t("inboxDeliverablesEmptyHint")}</small> : null}
                </div>
              )
            ) : workbenchInboxMode === "agents" ? (
              visibleAgentInboxEntries.length ? <AgentInboxList entries={visibleAgentInboxEntries} locale={locale}
                renderContact={({ agent, sessions: agentSessions, latest }) => {
                const isWorking = agentSessions.some((session) => busy[session.id]);
                return (
                  <AgentContact key={agent.ref} agent={agent} locale={locale} working={isWorking}
                    unread={agentSessions.some((session) => unread[session.id])}
                    selected={agentSessions.some((session) => session.id === active)}
                    time={latest?.updatedAt ? fmtTime(latest.updatedAt) : undefined}
                    preview={inboxMessagePreview(latest ? transcripts[latest.id] : undefined) || agentPublicTitle(agent)}
                    onDetails={() => openAgentDetails(agent.ref)}
                    onOpen={() => {
                        setWorkbenchInboxTarget(null);
                        setContactDirectoryOpen(false);
                        setQ("");
                        const targetCwd = latest?.cwd || agent.home || server?.cwd || "";
                        if (targetCwd) void openAgentConversation(agent.ref, targetCwd);
                      }} />
                );
              }} /> : <div className="inbox-empty"><small>{t("inboxAgentEmptyHint")}</small></div>
            ) : workbenchInboxMode === "external" ? (
              <>
                <div className="external-source-strip">
                  {[...externalSessionSourceGroups(externalSources ?? []).engines, ...externalSessionSourceGroups(externalSources ?? []).terminals].map((source) => (
                    <span className={`is-${source.state}`} key={source.id} title={source.id === "runtime" ? t("externalSessionsTerminalSources") : source.version || source.label}>
                      <i aria-hidden>{externalSourceMark(source.id)}</i>
                      <b>{source.id === "runtime" ? t("externalSessionsManagedTerminal") : source.label}</b>
                      <small>{externalSourceStateLabel(source.state)}</small>
                    </span>
                  ))}
                </div>
                {externalSessionsLoading && !visibleExternalInboxSessions.length ? (
                  <div className="inbox-empty"><small>{t("externalSessionsRefreshing")}</small></div>
                ) : visibleExternalInboxSessions.length ? (
                  <>
                    {visibleExternalInboxSessions.map((session) => (
                      <button
                        type="button"
                        className="inbox-contact is-external"
                        key={session.id}
                        onClick={() => {
                          setWorkbenchInboxTarget({ kind: "external", id: session.id });
                          setQ("");
                        }}
                      >
                        <span className={`external-inbox-avatar is-${session.sourceId}`} aria-hidden>
                          {externalSourceMark(session.sourceId)}
                        </span>
                        <span className="inbox-contact-copy">
                          <span className="inbox-contact-line">
                            <strong>{session.title}</strong>
                            <time>{fmtTime(session.updatedAt)}</time>
                          </span>
                          <span className="inbox-contact-line preview">
                            <span>{session.workspaceName}</span>
                            <b className={`external-state-dot is-${session.state}`}>{externalSessionStateLabel(session.state)}</b>
                          </span>
                        </span>
                      </button>
                    ))}
                    {externalSessionsNextCursor ? (
                      <button
                        type="button"
                        className="external-session-load-more"
                        disabled={externalSessionsLoading}
                        onClick={() => void loadMoreExternalSessions()}
                      >
                        {externalSessionsLoading
                          ? t("externalSessionsLoadingMore")
                          : t("externalSessionsLoadMore")}
                      </button>
                    ) : null}
                  </>
                ) : (
                  <div className="inbox-empty"><small>{externalSessionsError || t("externalSessionsEmpty")}</small></div>
                )}
              </>
            ) : visibleProjectGroups.length ? visibleProjectGroups.map(([cwd, list]) => {
              const sorted = sortInboxSessions(list, pins);
              const latest = sorted[0];
              const unreadCount = list.filter((session) => unread[session.id]).length;
              return (
                <div className="inbox-contact-shell" key={cwd}>
                  <button
                    type="button"
                    className={`inbox-contact is-project ${list.some((session) => session.id === active) ? "is-active" : ""}`}
                    title={cwd}
                    onClick={() => {
                      setWorkbenchInboxTarget({ kind: "project", id: cwd });
                      setQ("");
                    }}
                  >
                    <span className="inbox-project-avatar" aria-hidden><IconFolder size={21} /></span>
                    <span className="inbox-contact-copy">
                      <span className="inbox-contact-line">
                        <strong>{basename(cwd)}</strong>
                        <time>{latest?.updatedAt ? fmtTime(latest.updatedAt) : ""}</time>
                      </span>
                      <span className="inbox-contact-line preview">
                        <span>{latest?.title || cwd}</span>
                        {unreadCount > 0
                          ? <b className="inbox-unread">{unreadCount}</b>
                          : <b>{list.length}</b>}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="project-remove inbox-project-remove"
                    title={t("removeProject")}
                    aria-label={`${t("removeProject")}：${basename(cwd)}`}
                    onClick={() => removeProjectFromList(cwd)}
                  >
                    <span aria-hidden><IconClose size={13} /></span>
                  </button>
                </div>
              );
            }) : <div className="inbox-empty"><small>{t("inboxProjectEmptyHint")}</small></div>}
          </div>
          {footBar}
        </aside>
      )}

      {zone === "office" && (
        <aside className="sidebar office-sidebar">
          {brandBar}
          {activeSpaceId !== "personal" ? (
            <div className="artifact-sidebar-empty">{localResourceIsolationNotice}</div>
          ) : (
            <>
              <div className="artifact-sidebar-actions">
                <button
                  className="new"
                  onClick={() => void importArtifactFile()}
                  disabled={Boolean(artifactBusy)}
                >
                  {artifactBusy === "import" ? t("artifactImporting") : t("importFile")}
                </button>
              </div>
              <div className="sessions" key={zone}>
                <div className="group-h artifact-shelf-head">
                  {t("deliverables")}
                  <span className="count">
                    {artifacts && artifacts !== "old-server" ? artifacts.artifacts.length : 0}
                  </span>
                </div>
                {artifacts === "old-server" ? (
                  <div className="artifact-sidebar-empty">{t("artifactNeedsUpdate")}</div>
                ) : artifacts?.artifacts.length ? (
                  artifacts.artifacts.map((artifact) => (
                    <button
                      type="button"
                      className={`artifact-sidebar-card ${activeArtifact?.artifact.artifactId === artifact.artifactId ? "on" : ""}`}
                      key={artifact.artifactId}
                      onClick={() => void openArtifact(artifact.artifactId)}
                      title={artifact.title}
                    >
                      <span className={`artifact-sidebar-mark ${artifact.kind}`} />
                      <span className="artifact-sidebar-copy">
                        <strong>{artifact.title}</strong>
                        <small>
                          {artifact.kind === "presentation"
                            ? t("artifactTypePresentation")
                            : artifact.kind === "spreadsheet"
                              ? t("artifactTypeSpreadsheet")
                              : t("artifactTypeDocument")}
                          {" · "}
                          {artifact.extension.toUpperCase().slice(1)}
                        </small>
                      </span>
                    </button>
                  ))
                ) : (
                  <div className="artifact-sidebar-empty">
                    {artifacts ? t("noDeliverables") : t("loading")}
                  </div>
                )}
                {artifacts !== "old-server" && artifacts && artifacts.invalid > 0 && (
                  <div className="artifact-sidebar-empty" role="alert">
                    {t("artifactNeedsRepair")}
                  </div>
                )}
              </div>
            </>
          )}
          {footBar}
        </aside>
      )}

      {zone === "auto" && (
        <div className="sidebar automation-sidebar-shell">
          {brandBar}
          {activeSpaceId !== "personal" ? (
            <div className="autohint dim">{localResourceIsolationNotice}</div>
          ) : auto === "old-server" ? (
            <div className="autohint dim">{t("autoNeedsUpdate")}</div>
          ) : (
            <Suspense
              fallback={(
                <div className="autohint dim" role="status">{t("loading")}</div>
              )}
            >
              <AutomationSidebar
                copy={locale === "en" ? AUTOMATION_COPY_EN : undefined}
                jobs={auto?.jobs ?? null}
                sessions={auto?.sessions ?? null}
                scheduler={auto?.scheduler}
                view={autoView}
                onViewChange={(next) => {
                  sessionOpenRequestRef.current += 1;
                  setAutoView(next);
                  setAutoReplay(null);
                  if (next === "runs") markAutoSeen();
                }}
              />
            </Suspense>
          )}
          {footBar}
        </div>
      )}

      {zone === "groups" ? (
        <Suspense
          fallback={(
            <aside className="sidebar groups-sidebar">
              {brandBar}
              <div className="groups-sidebar-status">
                <span className="groups-status-light" aria-hidden />
                <span>{t("loading")}</span>
              </div>
              <div className="groups-sidebar-space" />
              {footBar}
            </aside>
          )}
        >
          <GroupsContextSidebar
            brand={brandBar}
            footer={footBar}
            copy={groupsCopy}
            directory={groupsDirectory}
            state={groupsState}
            switchingProfileId={groupsSwitchingProfileId || undefined}
            onSelectOrganization={selectGroupsOrganization}
            onRetryDirectory={() => void refreshGroupsDirectory()}
            onManageOrganizations={() => {
              setZone("settings");
              setSetSec("providers");
            }}
            onJoinOrganization={openOrganizationEnrollment}
            canManage={groupsCanManage}
          />
        </Suspense>
      ) : null}

      {/* ── main area ── */}
      {zone === "groups" ? (
        <Suspense
          fallback={(
            <main className="groups-stage">
              <div className="groups-stage-shell">
                <span className="groups-eyebrow">
                  {t("groupsEyebrow")}
                </span>
                <p className="dim">{t("loading")}</p>
              </div>
            </main>
          )}
        >
          <GroupsStage
            copy={groupsCopy}
            directory={groupsDirectory}
            state={groupsState}
            switchingProfileId={groupsSwitchingProfileId || undefined}
            onSelectOrganization={selectGroupsOrganization}
            onRetryDirectory={() => void refreshGroupsDirectory()}
            onManageOrganizations={() => {
              setZone("settings");
              setSetSec("providers");
            }}
            onJoinOrganization={openOrganizationEnrollment}
            canManage={groupsCanManage}
            onReadBoard={(profileId, taskState) => void readGroupsBoard(profileId, taskState)}
            onOpenTask={(profileId, taskId) => void openGroupsTask(profileId, taskId)}
            onCloseTask={() => dispatchGroups({ type: "closeTask" })}
            onCreateTask={createGroupsTask}
            onClaimTask={claimGroupsTask}
            onAckTask={ackGroupsTask}
            onTransitionTask={transitionGroupsTask}
            onCompleteTask={completeGroupsTask}
            onCancelTask={cancelGroupsTask}
            onCommentTask={commentGroupsTask}
            onManageModules={openSidebarSettings}
            onHide={() => {
              saveNavigationPreferences((current) =>
                withNavigationVisibility(
                  navigationContributions,
                  current,
                  "core.groups",
                  false,
                ));
              openSidebarSettings();
            }}
          />
        </Suspense>
      ) : zone === "auto" ? (
        // 🤖 the orchestration place — console density: job table on top, run timeline below;
        // a run opens as a READ-ONLY replay (fork is the only way to continue — automated
        // sessions never become live conversations here)
        <main className="chat board automation-board">
          {automationContent}
        </main>
      ) : zone === "office" ? (
        <div className={`extension-work office-extension-work${contextExtensionScreenVisible ? " has-visible-extension" : ""}${contextExtensionScreenVisible && contextExtensionDock?.mode === "maximized" ? " is-extension-maximized" : ""}`}>
          {!contextExtensionScreenVisible && (
            <div className="extension-primary">{officeHomeSurface}</div>
          )}
          {officeExtension && (
            <Suspense fallback={<aside className="extension-dock is-stage" aria-busy="true" />}>
              <ExtensionDock
                kind={officeExtension.surfaceKind}
                kindLabel={extensionKindLabel(officeExtension.surfaceKind)}
                title={officeExtension.title}
                source={t("extensionLocalCapability")}
                context={(officeExtension.type === "artifact" || officeExtension.type === "presentation-browser")
                  ? officeExtension.owner.revisionId.slice(-8).toUpperCase()
                  : "Office"}
                detail={activeArtifact?.artifact.dataResidency ?? "local"}
                mode={officeExtension.mode}
                placement="stage"
                loading={artifactBusy === "open" || (officeExtension.type === "presentation-browser"
                  ? !presentationBrowserSurface
                  : Boolean(activePresentation && !presentationPreviewHtml))}
                tabs={dockTabs}
                activeTabId={officeExtension.id}
                collapsed={!contextExtensionScreenVisible}
                copy={extensionCopy}
                onTabSelect={selectExtensionTab}
                onTabClose={closeDockTab}
                onModeChange={(mode) => setExtensionMode(officeExtension.id, mode)}
                onClose={() => setCurrentExtensionScreenVisible(false)}
              >
                {officeExtensionSurface}
              </ExtensionDock>
            </Suspense>
          )}
        </div>
      ) : (zone === "chat" || zone === "projects") && workbenchInboxMode === "external" ? (
        externalSessionCenterSurface
      ) : (zone === "chat" || zone === "projects") && contextExtensionDock ? (
        <div className={`extension-work${zone === "chat" ? " conversation-extension-work" : ""}${pendingApprovalVisible ? " has-pending-approval" : ""}${contextExtensionScreenVisible ? " has-visible-extension" : ""}${contextExtensionScreenVisible && effectiveConversationDockMode === "maximized" ? " is-extension-maximized" : ""}`}>
          <div className="extension-primary">{conversation(zone === "chat" ? "im" : "ide")}</div>
          <Suspense fallback={<aside className="extension-dock is-docked" aria-busy="true" />}>
            <ExtensionDock
              kind={contextExtensionDock.surfaceKind}
              kindLabel={extensionKindLabel(contextExtensionDock.surfaceKind)}
              title={contextExtensionDock.title}
              source={panelExtension?.plugin ?? (webPreviewExtension ? "Node · localhost" : t("extensionLocalCapability"))}
              context={contextExtensionDock.owner.place === "office" ? "Office" : basename(contextExtensionDock.owner.cwd)}
              detail={panelExtension || webPreviewExtension
                ? publicPanelOrigin((panelExtension ?? webPreviewExtension)!.url) ?? t("extensionLocalCapability")
                : (sessionArtifactExtension ?? presentationBrowserExtension)?.owner.revisionId.slice(-8).toUpperCase()}
              mode={effectiveConversationDockMode}
              loading={contextExtensionDock.type === "artifact" || contextExtensionDock.type === "presentation-browser"
                ? artifactBusy === "open" || activeArtifact?.artifact.artifactId !== contextExtensionDock.owner.artifactId
                  || (contextExtensionDock.type === "presentation-browser" && !presentationBrowserSurface)
                : contextExtensionDock.type === "legacy-panel" || contextExtensionDock.type === "web-preview"
                  ? extensionLoading
                  : false}
              tabs={dockTabs}
              activeTabId={contextExtensionDock.id}
              collapsed={!contextExtensionScreenVisible}
              addItems={extensionAddItems}
              copy={{ ...extensionCopy, backToChat: zone === "chat" ? (locale === "zh" ? "返回聊天" : "Back to chat") : undefined }}
              onTabSelect={selectExtensionTab}
              onTabClose={closeDockTab}
              onAddItem={openExtensionItem}
              onModeChange={(mode) => setExtensionMode(contextExtensionDock.id, mode)}
              onPopOut={panelExtension || webPreviewExtension
                ? () => popOutVisualExtension((panelExtension ?? webPreviewExtension)!)
                : undefined}
              onClose={() => setCurrentExtensionScreenVisible(false)}
            >
              {contextExtensionScreenVisible && effectiveConversationDockMode === "maximized" ? taskApprovalStatusSurface : null}
              {panelExtension && (
                <iframe
                  src={panelExtension.url}
                  title={panelExtension.title}
                  referrerPolicy="no-referrer"
                  onLoad={() => setExtensionLoading(false)}
                />
              )}
              {webPreviewExtension && (
                <iframe
                  src={webPreviewExtension.url}
                  title={webPreviewExtension.title}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"
                  allow="clipboard-read; clipboard-write; fullscreen"
                  referrerPolicy="no-referrer"
                  onLoad={() => setExtensionLoading(false)}
                />
              )}
              {sessionArtifactExtension
                && activeArtifact?.artifact.artifactId === sessionArtifactExtension.owner.artifactId
                && artifactWorkbenchSurface}
              {presentationBrowserExtension && presentationBrowserSurface}
              {workbenchToolExtension?.tool === "agents" && (
                <AgentCollaborationSurface
                  item={workbenchToolExtension}
                  client={clientRef.current}
                  agents={availableAgents}
                  locale={locale}
                  onOpenRuntimeSession={(sessionId) => {
                    setWorkbenchInboxMode("external");
                    setExternalSessionSourceId("runtime");
                    setWorkbenchInboxTarget({ kind: "external", id: sessionId });
                    setExternalTranscript(null);
                    setQ("");
                    refreshExternalSessions();
                  }}
                />
              )}
              {((workbenchToolExtension && workbenchToolExtension.tool !== "agents") || reviewExtension) && (
                <WorkbenchToolSurface
                  item={(workbenchToolExtension ?? reviewExtension)!}
                  client={clientRef.current}
                  items={transcripts[(workbenchToolExtension ?? reviewExtension)!.owner.sessionId] ?? []}
                  taskState={taskStates[(workbenchToolExtension ?? reviewExtension)!.owner.sessionId]}
                  onOpenBrowser={openBrowserFromTool}
                  onCompose={composeFromExtension}
                  onRunCommand={runCommandFromExtension}
                  copy={{
                    terminal: t("extensionTerminal"),
                    terminalHint: t("extensionTerminalHint"),
                    terminalEmpty: t("extensionTerminalEmpty"),
                    terminalCommand: t("extensionTerminalCommand"),
                    terminalSend: t("extensionTerminalSend"),
                    browser: t("extensionBrowser"),
                    browserHint: t("extensionBrowserHint"),
                    browserAddress: t("extensionBrowserAddress"),
                    browserOpen: t("extensionBrowserOpen"),
                    browserInvalid: t("extensionBrowserInvalid"),
                    files: t("extensionFiles"),
                    filesHint: t("extensionFilesHint"),
                    filesSearch: t("extensionFilesSearch"),
                    filesEmpty: t("extensionFilesEmpty"),
                    filesUse: t("extensionFilesUse"),
                    review: t("extensionReview"),
                    reviewHint: t("extensionReviewHint"),
                    reviewEmpty: t("extensionReviewEmpty"),
                    running: t("extensionRunning"),
                    ready: t("extensionReady"),
                  }}
                />
              )}
            </ExtensionDock>
          </Suspense>
        </div>
      ) : conversation(zone === "chat" ? "im" : "ide")}
      {colleagueManagePanel}

      {settingsOpen && (
        <div className="soft-dark-settings-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
          <div ref={settingsDialogRef} className="soft-dark-settings-dialog" role="dialog" aria-modal="true" aria-label={t("zoneSettings")} onKeyDown={(event) => {
            if (event.key === "Escape") { event.stopPropagation(); setSettingsOpen(false); }
            if (event.key !== "Tab") return;
            const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')).filter((node) => node.getClientRects().length > 0);
            const first = controls[0], last = controls[controls.length - 1];
            if (!first) { event.preventDefault(); return; }
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
          }}>
        <aside className="sidebar soft-dark-settings-nav">
          {brandBar}
          <button type="button" className="soft-dark-settings-close" aria-label={locale === "zh" ? "关闭设置" : "Close settings"} onClick={() => setSettingsOpen(false)}>×</button>
          <SettingsNavigation key={zone} section={setSec} label={t("settingsNavigation")}
            groupLabels={{ work: t("settingsGroupWork"), app: t("settingsGroupApp") }}
            labels={{ providers: t("setProviders"), connections: t("setConnections"),
              automations: t("setAutomations"), learning: t("setLearning"), capabilities: t("setCapabilities"),
              engine: t("setServer"), security: t("setSecurity"), mobile: t("setMobile"), lang: t("setLang") }}
            automationCount={activeSpaceId === "personal" ? autoUnread : 0}
            onIntent={preloadSettingsSection}
            onSelect={(section) => {
              if (section === "automations") openAutomations();
              else if (section === "security") openSecuritySettings("settings-computer-use");
              else setSetSec(section);
            }} />
          {footBar}
        </aside>
        <div className="chat board automation-board soft-dark-settings-stage">
          <div className="scroll boardpad setstage">
            {setSec !== "engine" ? desktopUpdateNotice : null}
            {setSec === "providers" && (
              <SettingsPage
                id="settings-provider-title"
                eyebrow={t("settingsSystem")}
                title={t("setProviders")}
                description={t("providerSettingsDescription")}
              >
                <Suspense
                  fallback={(
                    <div className="settings-empty" role="status">
                      {t("loading")}
                    </div>
                  )}
                >
                  <ProviderSettings
                    embedded
                    client={clientRef.current}
                    cwd={activeSession?.cwd ?? server?.cwd}
                    focusVisionRequest={visionSettingsFocusRequest}
                    focusOrganizationEnrollmentRequest={organizationEnrollmentFocusRequest}
                    focusConnection={providerSettingsConnectionFocus}
                    scope={activeSession ? "workspace" : "global"}
                    locale={locale}
                    engineNeedsRestart={engineVersionNeedsAttention}
                    engineRestarting={engineRestarting}
                    onRestartEngine={() => void restartBundledEngine()}
                    runRouteMutation={runProviderRouteMutation}
                    onOrganizationActivated={(profileId) => {
                      if (!setZone("groups")) return;
                      void refreshGroupsDirectory()
                        .then(() => dispatchGroups({ type: "selectProfile", profileId }))
                        .catch((reason) => setErr(String(reason instanceof Error ? reason.message : reason).slice(0, 240)));
                    }}
                    onSaved={(next: ProviderSettingsState) => {
                      setProviderRoutes(next);
                      setSetupRequired(!next.current.authenticated);
                      setServer((current) => current
                        ? { ...current, provider: next.current.provider, model: next.current.model }
                        : current);
                      void refreshGroupsDirectory();
                      void refreshOrganizationRoutes(activeSession?.cwd ?? server?.cwd).catch(() => {});
                      void refreshModelInfo(active
                        ? { sessionId: active }
                        : { cwd: server?.cwd }).catch(() => {});
                    }}
                  />
                </Suspense>
              </SettingsPage>
            )}
            {setSec === "connections" && (
              <SettingsPage id="settings-connections" eyebrow={t("settingsGroupGeneral")} title={t("setConnections")} description={locale === "zh" ? "管理聊天机器人、公司邮箱与主 Bot 的连接。" : "Manage chat bots, company mailboxes and the main Bot."}>
                <Suspense fallback={<div className="settings-empty" role="status">{t("loading")}</div>}>
                  <MailboxSettings key={`${activeSpaceId}:${server?.pid ?? "none"}:${phase}`} client={clientRef.current} space={activeSpace} locale={locale} />
                  <GatewaySettings client={clientRef.current} locale={locale} />
                </Suspense>
              </SettingsPage>
            )}
            {setSec === "learning" && (
              <Suspense
                fallback={(
                  <div className="settings-empty" role="status">
                    {t("loading")}
                  </div>
                )}
              >
                <LearningCenter
                  client={clientRef.current}
                  cwd={activeSession?.cwd ?? server?.cwd}
                  locale={locale}
                />
              </Suspense>
            )}
            {setSec === "automations" && (
              <SettingsPage
                id="settings-automations-title"
                eyebrow={t("settingsSystem")}
                title={t("setAutomations")}
                description={t("automationSettingsDescription")}
              >
                <div className="automation-settings-surface">{automationContent}</div>
              </SettingsPage>
            )}
            {setSec === "engine" && (
              <SettingsPage
                id="settings-engine-title"
                eyebrow={t("settingsSystem")}
                title={t("setServer")}
                description={t("engineDescription")}
              >
                <SettingsCard
                  title={t("versionTitle")}
                  description={t("versionDescription")}
                >
                  <SettingsItem
                    title={t("desktopVersion")}
                    description={t("desktopVersionHint")}
                  >
                    <SettingsBadge>{desktopVersion || "…"}</SettingsBadge>
                  </SettingsItem>
                  <SettingsItem
                    title={t("engineVersion")}
                    description={t("engineVersionHint")}
                  >
                    <SettingsBadge
                      tone={
                        engineVersionState === "matching"
                          ? "success"
                          : engineVersionNeedsAttention
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {server?.version || "…"}
                    </SettingsBadge>
                  </SettingsItem>
                  <SettingsItem title={t("activeModel")} description={t("activeModelHint")}>
                    <span className="settings-mono">{server?.provider}:{server?.model}</span>
                  </SettingsItem>
                  {server?.version && engineVersionNeedsAttention && (
                    <SettingsNotice
                      tone="warning"
                      title={t("engineMismatchTitle")}
                      actions={
                        <button
                          type="button"
                          className="compact"
                          disabled={engineRestarting}
                          onClick={() => void restartBundledEngine()}
                        >
                          {engineRestarting
                            ? t("engineRestarting")
                            : engineBlockingTasks.length > 0
                              ? t("engineRestartReviewTasks")
                              : t("engineRestartNow")}
                        </button>
                      }
                    >
                      {t("engineMismatchHint")} {BUNDLED_ENGINE_VERSION}
                    </SettingsNotice>
                  )}
                  {server?.version && engineVersionState === "newer" && (
                    <SettingsNotice tone="neutral" title={t("engineNewerTitle")}>
                      {t("engineNewerHint")} {BUNDLED_ENGINE_VERSION}
                    </SettingsNotice>
                  )}
                </SettingsCard>

                <CodingExecutorSettings key={`${activeSpaceId}:${server?.pid ?? "none"}:${phase}`}
                  client={phase === "ready" ? clientRef.current : null} cwd={server?.cwd}
                  personal={activeSpaceId === "personal"} t={t} />

                <SettingsCard
                  title={t("cliTitle")}
                  description={t("cliDescription")}
                  aside={
                    commandLineHara ? (
                      <SettingsBadge
                        tone={
                          commandLineHara.current && commandLineHara.managed
                            ? "success"
                            : commandLineHara.installed || commandLineHara.blocked
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {commandLineHara.blocked
                          ? t("cliBlocked")
                          : !commandLineHara.available
                            ? t("cliUnavailable")
                            : commandLineHara.current && commandLineHara.managed
                              ? t("cliCurrent")
                              : commandLineHara.current
                                ? t("cliManual")
                              : commandLineHara.installed
                                ? t("cliNeedsUpdate")
                                : t("cliNotInstalled")}
                      </SettingsBadge>
                    ) : undefined
                  }
                >
                  <SettingsItem title={t("cliBundledVersion")} description={t("cliBundledVersionHint")}>
                    <div className="settings-choice">
                      <SettingsBadge>{commandLineHara?.bundledVersion || BUNDLED_ENGINE_VERSION}</SettingsBadge>
                      <button
                        type="button"
                        className="ghost"
                        disabled={
                          commandLineBusy ||
                          !commandLineHara ||
                          (commandLineHara.current && commandLineHara.managed) ||
                          commandLineHara.blocked ||
                          !commandLineHara.available
                        }
                        onClick={() => void installCommandLineHara()}
                      >
                        {commandLineBusy
                          ? t("cliInstalling")
                          : commandLineHara?.current && commandLineHara.managed
                            ? t("cliCurrent")
                            : commandLineHara?.current
                              ? t("cliManage")
                            : commandLineHara?.installed
                              ? t("cliUpdate")
                              : t("cliInstall")}
                      </button>
                    </div>
                  </SettingsItem>
                  <SettingsItem title={t("cliInstallPath")} description={t("cliInstallPathHint")}>
                    <span className="settings-mono settings-update-storage-path">{commandLineHara?.path || "~/.hara/bin/hara"}</span>
                  </SettingsItem>
                  <CommandLineDiagnostics managed={commandLineHara} onManagedStatus={setCommandLineHara} t={t} />
                  {commandLineHara?.blocked && (
                    <SettingsNotice tone="error" title={t("cliBlockedTitle")}>
                      {t("cliBlockedHint")}
                    </SettingsNotice>
                  )}
                  {commandLineHara?.available === false && !commandLineHara.blocked && (
                    <SettingsNotice tone="error" title={t("cliUnavailableTitle")}>
                      {t("cliUnavailableHint")}
                    </SettingsNotice>
                  )}
                  {commandLineNotice ? (
                    <SettingsNotice tone={commandLineTone} title={commandLineNotice}>
                      {commandLineTone === "success" ? t("cliPathReminder") : undefined}
                    </SettingsNotice>
                  ) : commandLineHara?.current && commandLineHara.managed ? (
                    <SettingsNotice tone="success" title={t("cliReadyTitle")}>
                      {t("cliPathReminder")}
                    </SettingsNotice>
                  ) : commandLineHara?.current ? (
                    <SettingsNotice tone="neutral" title={t("cliManualTitle")}>
                      {t("cliManualHint")}
                    </SettingsNotice>
                  ) : null}
                </SettingsCard>

                <SettingsCard
                  title={t("updatesTitle")}
                  description={t("updatesDescription")}
                  aside={
                    updAvail
                      ? <SettingsBadge tone="warning">{t("updateAvail")} · {updAvail}</SettingsBadge>
                      : undefined
                  }
                >
                  {updatesAllowed ? legacyCheckFeedback : null}
                  <SettingsItem title={t("automaticCheck")} description={updatesAllowed ? t("automaticCheckHint") : t(
                    updateVersion.availability === "loading" ? "ws.updates.readingVersion" :
                      updateVersion.availability === "failed" ? "ws.updates.versionUnavailable" : "ws.updates.modeUnavailable"
                  )}>
                    {updateVersion.availability === "failed" ?
                      <button type="button" onClick={updateVersion.retry}>{t("ws.updates.readVersionAgain")}</button> : null}
                    <button type="button" className="ghost" disabled={!updatesAllowed || updating || updateReady}
                      onClick={() => void checkLegacyDesktopUpdate()}>
                      {t(legacyUpdateFailure ? "updateRetry" : "checkUpdate")}
                    </button>
                    {updatesAllowed && updAvail && !legacyChecking && !updating && !legacyUpdateFailure ?
                      <button type="button" onClick={() => void downloadDesktopUpdate()}>{t("updateNow")}</button> : null}
                  </SettingsItem>
                  {updateStorage?.supported && (
                    <>
                      <SettingsItem title={t("updateStorageTitle")} description={t("updateStorageHint")}>
                        <div className="settings-update-storage-control">
                          <SettingsBadge tone={updateStorage.managedEntries > 0 ? "warning" : "success"}>
                            {updateStorage.managedEntries > 0
                              ? `${updateStorage.managedEntries} · ${formatStorageBytes(updateStorage.managedBytes, locale)}`
                              : t("updateStorageEmpty")}
                          </SettingsBadge>
                          <button
                            type="button"
                            className="ghost"
                            disabled={updateStorageBusy || updateStorage.managedEntries === 0}
                            onClick={() => void cleanDesktopUpdateStorage()}
                          >
                            {updateStorageBusy ? t("updateStorageCleaning") : t("updateStorageClean")}
                          </button>
                        </div>
                      </SettingsItem>
                      <SettingsItem title={t("updateStoragePath")} description={t("updateStoragePathHint")}>
                        <span
                          className="settings-mono settings-update-storage-path"
                          title={updateStorage.directory}
                        >
                          {updateStorage.directory}
                        </span>
                      </SettingsItem>
                      {updateStorageNotice && (
                        <SettingsNotice tone={updateStorageNotice.tone} title={updateStorageNotice.title} />
                      )}
                      {(!updateStorage.scanComplete || updateStorage.protectedEntries > 0) && (
                        <SettingsNotice tone="warning" title={t("updateStorageProtectedTitle")}>
                          {t("updateStorageProtectedHint")}
                        </SettingsNotice>
                      )}
                    </>
                  )}
                  {updateReady ? (
                    <SettingsNotice
                      tone={updateTone}
                      title={
                        updateTone === "warning" || updateTone === "error"
                          ? t("restartBlockedTitle")
                          : t("updateReadyTitle")
                      }
                      actions={
                        <button type="button" disabled={updating} onClick={() => void restartForUpdate()}>
                          {t("restartNow")}
                        </button>
                      }
                    >
                      {upd || t("restartToApply")}
                    </SettingsNotice>
                  ) : upd && !legacyResultTitle ? (
                    <SettingsNotice tone={updateTone} title={upd} />
                  ) : null}
                </SettingsCard>
              </SettingsPage>
            )}
            {setSec === "security" && (
              <SettingsPage
                id="settings-security-title"
                eyebrow={t("settingsSystem")}
                title={t("setSecurity")}
                description={t("securityDescription")}
              >
                <ComputerUseSettings
                  client={clientRef.current}
                  cwd={server?.cwd}
                  restarting={engineRestarting}
                  t={t}
                  onRestartEngine={() => void restartBundledEngine()}
                  onPluginsChanged={() => void refreshPluginInventory()}
                />
                <DecisionGuardSettings
                  client={clientRef.current}
                  cwd={server?.cwd}
                  locale={locale}
                  restarting={engineRestarting}
                  onRestartEngine={() => void restartBundledEngine()}
                />
                <SettingsCard title={t("approvalTitleSetting")} description={t("approvalDescription")}>
                  <SettingsItem
                    title={t("defaultApprovalTitle")}
                    description={t("apprHint")}
                    htmlFor="hara-default-approval"
                  >
                  <select
                    id="hara-default-approval"
                    value={defaultApproval}
                    onChange={(e) => {
                      const approval = parseApprovalMode(e.target.value);
                      setDefaultApproval(approval);
                      localStorage.setItem("hara.approval", approval);
                    }}
                  >
                    <option value="">{t("approvalDefault")}</option>
                    <option value="suggest">{t("approvalSuggest")}</option>
                    <option value="auto-edit">{t("approvalAutoEdit")}</option>
                    <option value="full-auto">{t("approvalFullAuto")}</option>
                  </select>
                  </SettingsItem>
                  <SettingsNotice
                    tone={defaultApproval === "full-auto" ? "warning" : "neutral"}
                    title={defaultApproval === "full-auto" ? t("fullAutoWarning") : t("boundaryTitle")}
                  >
                    {defaultApproval === "full-auto" ? t("fullAutoWarningHint") : t("boundaryHint")}
                  </SettingsNotice>
                </SettingsCard>
                <SettingsCard
                  title={t("executionDisplayTitle")}
                  description={t("executionDisplayDescription")}
                >
                  <SettingsItem
                    title={t("executionDisplayTitle")}
                    description={
                      executionViewMode === "debug"
                        ? t("executionModeDebugHint")
                        : executionViewMode === "standard"
                          ? t("executionModeStandardHint")
                          : t("executionModeConciseHint")
                    }
                  >
                    <div
                      className="settings-choice"
                      role="radiogroup"
                      aria-label={t("executionDisplayTitle")}
                    >
                      {EXECUTION_VIEW_MODES.map((mode) => (
                        <button
                          type="button"
                          role="radio"
                          key={mode}
                          className={executionViewMode === mode ? "" : "ghost"}
                          aria-checked={executionViewMode === mode}
                          onClick={() => saveExecutionViewMode(mode)}
                        >
                          {mode === "debug"
                            ? t("executionModeDebug")
                            : mode === "standard"
                              ? t("executionModeStandard")
                              : t("executionModeConcise")}
                        </button>
                      ))}
                    </div>
                  </SettingsItem>
                  <SettingsNotice tone="neutral" title={t("executionPrivacyTitle")}>
                    {t("executionPrivacyHint")}
                  </SettingsNotice>
                </SettingsCard>
              </SettingsPage>
            )}
            {setSec === "mobile" && (
              <SettingsPage
                id="settings-mobile-title"
                eyebrow={t("settingsSystem")}
                title={t("setMobile")}
                description={t("mobileSettingsDescription")}
              >
                <Suspense
                  fallback={(
                    <div className="settings-empty" role="status">
                      {t("loading")}
                    </div>
                  )}
                >
                  <MobilePairingSettings client={clientRef.current} locale={locale} />
                </Suspense>
              </SettingsPage>
            )}
            {setSec === "lang" && (
              <SettingsPage
                id="settings-language-title"
                eyebrow={t("settingsSystem")}
                title={t("setLang")}
                description={t("languageDescription")}
              >
                <SettingsCard title={t("appearanceTheme")} description={t("appearanceThemeHint")}>
                  <SettingsItem title={t("appearanceThemeChoice")}>
                    <div
                      className="theme-choice"
                      role="radiogroup"
                      aria-label={t("appearanceThemeChoice")}
                    >
                      {THEME_PREFERENCES.map((preference) => {
                        const selected = themePreference === preference;
                        const label = preference === "system"
                          ? t("themeSystem")
                          : preference === "light"
                            ? t("themeLight")
                            : t("themeDark");
                        const hint = preference === "system"
                          ? t("themeSystemHint")
                          : preference === "light"
                            ? t("themeLightHint")
                            : t("themeDarkHint");
                        return (
                          <button
                            type="button"
                            role="radio"
                            key={preference}
                            className={`theme-option ${selected ? "is-selected" : ""}`}
                            aria-checked={selected}
                            onClick={() => chooseTheme(preference)}
                          >
                            <span className={`theme-preview ${preference}`} aria-hidden="true">
                              <span className="theme-preview-rail" />
                              <span className="theme-preview-stage">
                                <span className="theme-preview-line" />
                                <span className="theme-preview-card" />
                              </span>
                            </span>
                            <span className="theme-option-copy">
                              <strong>{label}</strong>
                              <small>{hint}</small>
                            </span>
                            <span className="theme-option-check" aria-hidden="true">✓</span>
                          </button>
                        );
                      })}
                    </div>
                  </SettingsItem>
                </SettingsCard>
                <SettingsCard title={t("displayLanguage")} description={t("displayLanguageHint")}>
                  <SettingsItem title={t("languageChoice")}>
                    <div className="settings-choice">
                      <button className={locale === "zh" ? "" : "ghost"} aria-pressed={locale === "zh"} onClick={() => locale !== "zh" && flipLocale()}>
                        中文
                      </button>
                      <button className={locale === "en" ? "" : "ghost"} aria-pressed={locale === "en"} onClick={() => locale !== "en" && flipLocale()}>
                        English
                      </button>
                    </div>
                  </SettingsItem>
                </SettingsCard>
                {advancedSidebarSettings}
              </SettingsPage>
            )}
            {setSec === "capabilities" && (
              <Suspense
                fallback={(
                  <div className="settings-empty" role="status">
                    {t("loading")}
                  </div>
                )}
              >
                <CapabilityDirectory
                  plugins={plugins}
                  skills={skills}
                  isSkillCreating={assistantCreating}
                  isPanelBusy={(pluginName, panelId) =>
                    panelBusy === panelOperationKey(pluginName, panelId)}
                  copy={{
                    eyebrow: t("settingsCapabilities"),
                    title: t("setCapabilities"),
                    description: t("capabilitiesDescription"),
                    search: t("capabilityDirectorySearch"),
                    installed: t("capabilitySourceInstalled"),
                    mySkills: t("capabilitySourceSkills"),
                    installedTitle: t("installedCapabilities"),
                    installedHint: t("installedCapabilitiesHint"),
                    loading: t("loading"),
                    empty: t("noCapabilities"),
                    installHint: t("capabilityInstallHint"),
                    recipes: t("capabilityRecipes"),
                    specialists: t("capabilitySpecialists"),
                    connections: t("capabilityConnections"),
                    enable: t("enableCapability"),
                    disable: t("disableCapability"),
                    enabled: t("enabled"),
                    disabled: t("disabled"),
                    showPanelInSidebar: t("showPanelInSidebar"),
                    hidePanelFromSidebar: t("hidePanelFromSidebar"),
                    noResults: t("capabilityNoResults"),
                    createSkill: t("createSkill"),
                    skillConversationStarting: t("skillConversationStarting"),
                    skillBuilderTitle: t("skillBuilderTitle"),
                    skillBuilderDescription: t("skillBuilderDescription"),
                    skillBuilderSafetyTitle: t("skillBuilderSafetyTitle"),
                    skillBuilderSafetyDescription: t("skillBuilderSafetyDescription"),
                    availableSkills: t("availableSkills"),
                    availableSkillsHint: t("availableSkillsHint"),
                    noSkills: t("noSkills"),
                    skillSourceProject: t("skillSourceProject"),
                    skillSourcePersonal: t("skillSourcePersonal"),
                    skillSourceCapability: t("skillSourceCapability"),
                  }}
                  onCreateSkill={() => void startSkillCreation()}
                  onTogglePlugin={(name, enabled) => void togglePlugin(name, enabled)}
                  onOpenPanel={(pluginName, panel) => void openPanel(pluginName, panel)}
                  panelInDock={(pluginName, panelId) => {
                    const id = pluginNavigationContributionId(pluginName, panelId);
                    const contribution = id ? pluginNavigationById.get(id) : undefined;
                    return Boolean(contribution && navigationIsVisible(contribution, navigationPreferences));
                  }}
                  onTogglePanelInDock={(pluginName, panelId, visible) => {
                    const id = pluginNavigationContributionId(pluginName, panelId);
                    if (!id || !pluginNavigationById.has(id)) return;
                    saveNavigationPreferences((current) =>
                      withNavigationVisibility(navigationContributions, current, id, visible));
                  }}
                />
              </Suspense>
            )}
          </div>
        </div>
          </div>
        </div>
      )}

      {talentMarketOpen && agentBlueprintFeatureReady ? (
        <Suspense fallback={<div className="talent-market-loading" role="status">{locale === "zh" ? "正在打开人才中心…" : "Opening Talent Bureau…"}</div>}>
          <TalentMarket
            locale={locale}
            hiredBlueprintIds={hiredBlueprintIds}
            suspended={hireAgentOpen && Boolean(hireAgentBlueprint)}
            onClose={() => {
              setTalentMarketOpen(false);
              setHireAgentBlueprint(null);
            }}
            onCustomHire={() => {
              setTalentMarketOpen(false);
              openCustomRecruitment();
            }}
            onHire={(blueprint) => {
              setHireAgentError("");
              setHireAgentBlueprint(blueprint);
              setHireAgentOpen(true);
            }}
          />
        </Suspense>
      ) : null}
      {detailsAgent ? (
        <Suspense fallback={<div className="agent-details-loading" role="status">{locale === "zh" ? "正在打开同事详情…" : "Opening colleague details…"}</div>}>
          <AgentDetailsDrawer key={`${activeSpaceId}:${detailsAgent.ref}`} agent={detailsAgent} locale={locale}
            historyCount={inboxSessionsForAgent(spaceSessions, detailsAgent.ref).length}
            onClose={() => setDetailsAgentRef(null)}
            onHistory={() => {
              setWorkbenchInboxTarget({ kind: "agent", id: detailsAgent.ref });
              setQ(""); setContactDirectoryOpen(true); setDetailsAgentRef(null);
            }}
            onManage={() => { setDetailsAgentRef(null); openAgentProfile(detailsAgent.ref); }} />
        </Suspense>
      ) : null}
      {profileAgent ? (
        <AgentProfileEditor
          agent={profileAgent}
          locale={locale}
          modelEntries={activeModelInfo?.entries}
          defaultModel={activeModelInfo?.defaultModel}
          defaultReasoningEffort={activeModelInfo?.defaultReasoningEffort}
          runtimeOptions={agentCatalog?.runtimeOptions}
          onSaveRuntime={clientRef.current?.supports("agents.set-runtime") ? (id) => void saveAgentRuntime(id) : undefined}
          saving={profileAgentSaving}
          error={profileAgentError}
          onClose={() => {
            if (profileAgentSaving) return;
            setProfileAgentRef(null);
            setProfileAgentError("");
          }}
          onSave={(profile, execution) => void saveAgentProfile(profile, execution)}
          onArchive={() => void archiveProfileAgent()}
        />
      ) : null}
      {hireAgentOpen ? (
        <HireAgentDialog
          key={hireAgentBlueprint?.id ?? "custom-agent"}
          locale={locale}
          saving={hireAgentSaving}
          error={hireAgentError}
          blueprint={hireAgentBlueprint}
          runtimeOptions={agentCatalog?.runtimeOptions}
          suspended={talentMarketOpen && !hireAgentBlueprint}
          onBrowseCandidates={agentBlueprintFeatureReady ? openTalentMarket : undefined}
          onClose={() => {
            if (hireAgentSaving) return;
            setHireAgentOpen(false);
            setHireAgentError("");
            setHireAgentBlueprint(null);
          }}
          onHire={(input) => void hireAgent(input)}
        />
      ) : null}

    </div>
  );
}
