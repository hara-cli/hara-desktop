import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { classifyEngineVersion } from "../src/engine-version.js";
import { isImeCompositionKey } from "../src/ime.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("all Desktop composers keep IME commit Enter out of submit shortcuts", () => {
  assert.equal(isImeCompositionKey({ isComposing: true, keyCode: 13 }), true);
  assert.equal(isImeCompositionKey({ isComposing: false, keyCode: 229 }), true);
  assert.equal(isImeCompositionKey({ isComposing: false, keyCode: 13 }), false);

  for (const file of ["App.tsx", "WorkStarter.tsx", "ExternalSessionCenter.tsx"]) {
    const source = readFileSync(`${root}/src/${file}`, "utf8");
    assert.match(source, /onCompositionStart=/, `${file} tracks an active composition`);
    assert.match(source, /onCompositionEnd=/, `${file} retires an active composition`);
    assert.match(source, /isImeCompositionKey\([^)]*nativeEvent\)/, `${file} covers WebKit keyCode 229`);
  }
});

test("Hara Live composer sends with Enter and keeps provider-specific status copy", () => {
  const center = readFileSync(`${root}/src/ExternalSessionCenter.tsx`, "utf8");
  const i18n = readFileSync(`${root}/src/i18n.ts`, "utf8");

  assert.match(center, /event\.key === "Enter" && !event\.shiftKey/);
  assert.match(center, /event\.currentTarget\.form\?\.requestSubmit\(\)/);
  assert.match(center, /selected\?\.agentKind === "claude" \|\| selected\?\.sourceId === "claude"/);
  assert.match(center, /liveClaude \? copy\.liveClaudeTitle : copy\.liveCodexTitle/);
  assert.match(i18n, /externalSessionsLiveClaudeTitle: "已连接到 Claude Code 活跃会话"/);
  assert.match(i18n, /externalSessionsLiveCodexTitle: "已连接到 Codex 活跃会话"/);
  assert.match(i18n, /externalSessionsAuthenticationRequiredTitle: "Claude 认证没有共享给 Hara"/);
  assert.match(center, /continuationUnavailableReason === "authentication_required"/);
});

test("Hara Live keeps structured work and the native terminal as two views of one session", () => {
  const center = readFileSync(`${root}/src/ExternalSessionCenter.tsx`, "utf8");
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const terminal = readFileSync(`${root}/src/ExternalNativeTerminalSurface.tsx`, "utf8");
  const centerCss = readFileSync(`${root}/src/ExternalSessionCenter.css`, "utf8");

  assert.match(center, /onCreate: \(agentKind: ExternalRuntimeAgentKind, launch: ExternalRuntimeLaunchOptions\)/);
  assert.match(center, /runtimeModels\[runtimeAgentKind\]/);
  assert.match(center, /sandboxMode: mode as ExternalRuntimeLaunchOptions\["sandboxMode"\]/);
  assert.match(center, /permissionMode: mode as ExternalRuntimeLaunchOptions\["permissionMode"\]/);
  assert.match(center, /const \[drafts, setDrafts\] = useState<Record<string, string>>\(\{\}\)/);
  assert.match(center, /const inspectorView = selectedId[\s\S]{0,120}inspectorViews\[selectedId\]/);
  assert.match(center, /selected\?\.sourceId === "runtime" && \(selected\.state === "waiting" \|\| selected\.state === "error"\)/,
    "a Hara Live terminal waiting for input or needing recovery opens directly into its actionable native terminal");
  assert.match(center, /inspectorView === "terminal" && terminalSupported/);
  assert.match(center, /external-session-layout extension-work[\s\S]*has-visible-extension/,
    "the native terminal uses the reusable resizable extension-screen layout");
  assert.match(center, /<ExtensionDock[\s\S]*kind="terminal"[\s\S]*mode=\{terminalDockMode\}/,
    "the terminal can be resized, hidden, and maximized independently of the conversation");
  assert.match(center, /terminalDockModes\[selectedId\] \?\? "maximized"/,
    "an interactive terminal opens at a usable full-workspace size by default");
  assert.match(center, /mode=\{terminalDockMode\}[\s\S]{0,100}showModeLabel/,
    "the full-width and split terminal modes remain visible actions rather than icon-only guesswork");
  assert.match(center, /source=\{locale === "zh" \? "Hara 终端" : "Hara Terminal"\}/,
    "the embedded renderer uses the Hara product name without leaking an internal runtime dependency");
  assert.doesNotMatch(center, /source="Herdr|Herdr · Hara Terminal/,
    "the internal PTY bridge name never leaks into the end-user terminal header");
  assert.match(centerCss, /\.external-session-layout\.extension-work\s*\{\s*display:\s*grid;/,
    "the generic extension flex layout cannot squeeze the details view out of its responsive grid");
  assert.match(terminal, /data-native-context-menu="true"/,
    "the terminal keeps native selection and copy affordances");
  assert.match(terminal, /terminal\.onData\(queueInput\)/,
    "physical keyboard input goes through the raw terminal stream instead of a prompt textbox");
  assert.match(terminal, /onPointerDownCapture=\{focusTerminal\}/,
    "clicking anywhere in the terminal explicitly restores physical keyboard focus");
  assert.match(terminal, /terminal\.textarea\?\.focus\(\{ preventScroll: true \}\)/,
    "the WebKit-hosted xterm input textarea receives focus without scrolling the workbench");
  assert.match(terminal, /tabIndex=\{terminalStatus === "control" \? 0 : -1\}/,
    "the controlled terminal is a discoverable keyboard focus target");
  assert.match(terminal, /window\.matchMedia\("\(pointer: coarse\)"\)\.matches/,
    "touch devices expose special-key controls by default while desktop keyboards retain terminal space");
  assert.match(terminal, /aria-expanded=\{softkeysVisible\}/,
    "desktop users can reveal the bilingual special-key controls explicitly");
  assert.match(terminal, /\["Enter", "确认", "\\r"\]/,
    "interactive provider choices expose a one-click Enter confirmation");
  assert.match(terminal, /\["Ctrl\+C", "中断", "\\u0003"\]/,
    "Ctrl+C sends the real interrupt byte instead of a mislabeled UI action");
  assert.match(terminal, /onScroll\(current\.streamId, direction, lines\)/,
    "page controls relay real provider-terminal scroll events rather than moving only a stale local snapshot");
  assert.match(center, /onScroll=\{onTerminalScroll\}/);
  assert.match(app, /client\.terminalScroll\(streamId, direction, lines\)/);
  assert.doesNotMatch(terminal, /WezTerm|wezterm/,
    "the built-in Hara Terminal does not advertise one optional third-party terminal as a requirement");
  assert.doesNotMatch(center, /在 WezTerm 打开|Open in WezTerm/,
    "the public terminal workbench stays provider-neutral until generic external adapters are available");
  assert.match(terminal, /event\.seq !== prior \+ 1 && !event\.full/,
    "a dropped incremental frame fails closed instead of corrupting the terminal view");
  assert.match(terminal, /unresolvedInputErrorRef\.current = cause[\s\S]*await inputTailRef\.current;[\s\S]*throw unresolvedInputErrorRef\.current/,
    "a failed keyboard batch blocks control handoff instead of acknowledging a lower input fence");
  assert.match(terminal, /acceptingInputRef\.current = false;[\s\S]*unresolvedInputErrorRef\.current = cause/,
    "an unresolved keyboard batch stops accepting later input on the same sequence fence");
  assert.match(terminal, /onRelease\(current\.streamId, force\)/,
    "an explicit reconnect propagates its discard decision to the transport release");
  assert.match(client, /const operation = previous\.catch\(\(\) => \{\}\)\.then[\s\S]*terminalInputQueues\.set\(streamId, tail\)/,
    "the Desktop transport preserves a failed input fence while allowing an exact retry");
  assert.match(client, /releaseTerminal\(streamId: string, discardPendingInput = false\)[\s\S]*if \(discardPendingInput\) this\.terminalInputQueues\.delete\(streamId\)[\s\S]*else await \(this\.terminalInputQueues\.get\(streamId\)/,
    "only an explicit discard path bypasses a failed input queue before releasing control");
  assert.match(center, /terminalStreaming \|\| inspectorView !== "terminal"/,
    "one-second text polling is retained only as an old-engine fallback");
  assert.match(app, /externalSessionActions\[selectedExternalSession\.id\]/);
  assert.match(app, /externalSessionApprovals\[selectedExternalSession\.id\]/);
  assert.match(app, /externalSessionActionErrors\[selectedExternalSession\.id\]/);
  assert.match(client, /external\.sessions\.terminal\.snapshot/);
  assert.match(client, /external\.sessions\.terminal\.input/);
  assert.match(client, /external\.sessions\.terminal\.key/);
  assert.match(client, /external\.sessions\.terminal\.attach/);
  assert.match(client, /external\.sessions\.terminal\.raw-input/);
  assert.match(client, /external\.sessions\.terminal\.resize/);
  assert.match(client, /external\.sessions\.terminal\.open-wezterm/);
  assert.match(client, /external\.sessions\.remove/);
  assert.match(app, /external\.sessions\.runtime-remove\.v1/);
  assert.match(app, /window\.confirm\(\[/,
    "ending the original provider terminal requires explicit user confirmation");
  assert.match(terminal, /terminalStatus === "closed" \|\| terminalStatus === "error" \|\| terminalStatus === "external"/,
    "ended and transferred terminals expose reconnection instead of a permanent waiting label");
  assert.match(center, /legacyError=\{terminalError \|\| actionError\}/,
    "old-engine terminal failures stay visible inside the extension screen");
});

test("expired company Spaces stay visible for recovery but cannot be selected", () => {
  const switcher = readFileSync(`${root}/src/SpaceSwitcher.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  assert.match(client, /accessState\?: OrganizationAccessState/);
  assert.doesNotMatch(switcher, /directory\.spaces\.length === 1 && active\.kind === "personal"/,
    "the selected Workspace-first design keeps even a solo context visible");
  assert.match(switcher, /当前目录已固定工作空间/);
  assert.doesNotMatch(switcher, /\?\? directory\?\.spaces\[0\]/,
    "an unavailable active Workspace never falls into the first directory entry");
  assert.doesNotMatch(switcher, /当前项目已固定空间/,
    "the Space boundary no longer reintroduces Project as a product concept");
  assert.match(switcher, /space\.accessState === "expired" \|\| space\.accessState === "invalid"/);
  assert.match(switcher, /spaceUnavailable && space\.id !== directory\.activeId/);
  assert.match(switcher, /重新注册后可切换/);
});

test("every in-app Desktop Hara mark uses the generated V3.2 B master", () => {
  const mark = readFileSync(`${root}/src/mark.tsx`, "utf8");
  const svg = readFileSync(`${root}/src/assets/hara-mark.svg`, "utf8");
  const talentMarket = readFileSync(`${root}/src/TalentMarket.tsx`, "utf8");
  const recovery = readFileSync(`${root}/src/RendererRecovery.tsx`, "utf8");
  const staticShell = readFileSync(`${root}/index.html`, "utf8");
  const workbench = readFileSync(`${root}/src/WorkbenchToolSurface.tsx`, "utf8");

  assert.match(mark, /import haraMarkUrl from "\.\/assets\/hara-mark\.svg"/);
  assert.doesNotMatch(mark, /haraMicroMarkUrl|size <= 24/);
  assert.match(mark, /<img src=\{haraMarkUrl\}/);
  assert.match(talentMarket, /<HaraLogo size=\{30\} \/>/);
  assert.doesNotMatch(talentMarket, /talent-market-brand-mark" aria-hidden>H</);
  assert.match(recovery, /<HaraLogo size=\{38\} \/>/);
  assert.match(staticShell, /mark\.src = "\/hara-mark\.svg"/);
  assert.doesNotMatch(recovery, /renderer-recovery-mark" aria-hidden="true">H</);
  assert.doesNotMatch(workbench, /<span aria-hidden>H<\/span>/);
  assert.match(svg, /data-brand-version="3\.2"/);
  assert.match(svg, /d="M396 3366/);
  assert.match(svg, /d="M2962 3371/);
  assert.match(svg, /d="M1950 2059/);
  assert.doesNotMatch(svg, /M604 4545/, "the obsolete auto-traced path must not return");
});

test("markdown code selections remain legible on the dark code surface in every theme", () => {
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const daylight = readFileSync(`${root}/src/theme-light.css`, "utf8");
  const codeBlock = css.match(/\.md pre code \{([\s\S]*?)\n\}/)?.[1] ?? "";
  const selection = css.match(/\.md pre code::selection \{([\s\S]*?)\n\}/)?.[1] ?? "";

  assert.match(codeBlock, /color:\s*#f5f2eb\s*;/);
  assert.match(selection, /background:\s*var\(--code-selection-bg\)\s*;/);
  assert.match(selection, /color:\s*var\(--code-selection-fg\)\s*;/);
  assert.match(css, /--code-selection-bg:\s*#a94334\s*;/);
  assert.match(daylight, /--code-selection-bg:\s*#a94334\s*;/);
});

test("the transcript scrolls without pushing the composer outside a short window", () => {
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const chat = css.match(/^\.chat \{([\s\S]*?)\n\}/m)?.[1] ?? "";
  const scroll = css.match(/^\.scroll \{([\s\S]*?)\n\}/m)?.[1] ?? "";
  const inputbar = css.match(/^\.inputbar \{([\s\S]*?)\n\}/m)?.[1] ?? "";

  assert.match(chat, /min-height:\s*0\s*;/, "the conversation column may shrink inside the app shell");
  assert.match(chat, /overflow:\s*hidden\s*;/, "only the transcript owns vertical overflow");
  assert.match(scroll, /min-height:\s*0\s*;/, "long messages shrink into the transcript scroller");
  assert.match(scroll, /overflow-y:\s*auto\s*;/);
  assert.match(inputbar, /flex:\s*0\s+0\s+auto\s*;/, "the composer remains visible at every supported height");
});

test("rail buttons reset global padding so navigation SVGs cannot collapse into dots", () => {
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const rail = readFileSync(`${root}/src/AppRail.tsx`, "utf8");
  const railButton = css.match(/\.rail button \{([\s\S]*?)\n\}/)?.[1] ?? "";
  const railSvg = css.match(/\.rail button > svg \{([\s\S]*?)\n\}/)?.[1] ?? "";

  assert.match(railButton, /padding:\s*0\s*;/);
  assert.match(railButton, /flex:\s*0\s+0\s+34px\s*;/);
  assert.match(railButton, /color:\s*#d0cdc6\s*;/);
  assert.match(railSvg, /flex:\s*0\s+0\s+auto\s*;/);
  assert.match(app, /<AppRail/);
  assert.match(rail, /<nav className="rail" aria-label=\{labels\.mainNavigation\}>/);
  assert.match(rail, /aria-current=\{activePlace === "settings" \? "page" : undefined\}/);
});

test("the app shell delegates stable navigation and transcript presentation", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const rail = readFileSync(`${root}/src/AppRail.tsx`, "utf8");
  const timeline = readFileSync(`${root}/src/ConversationTimeline.tsx`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const diff = css.match(/^\.diff \{([\s\S]*?)\n\}/m)?.[1] ?? "";

  assert.match(app, /type AppPlace,[\s\S]*type AppRailItem,[\s\S]*from "\.\/AppRail"/);
  assert.match(app, /<ConversationTimeline/);
  assert.doesNotMatch(app, /<nav className="rail"/);
  assert.match(rail, /export type \{ AppPlace \} from "\.\/navigation"/);
  assert.match(rail, /items\.map\(\(item\) =>/);
  assert.match(timeline, /case "approval"/, "approvals stay in the session timeline");
  assert.match(timeline, /className="approval-card-head"/, "approval requests render as an in-conversation action card");
  assert.match(timeline, /approvalViewRequest/, "long permission requests remain available without dominating the chat");
  assert.match(timeline, /approvalScopeHint/, "the card explains one-time versus scoped persistent approval");
  assert.match(timeline, /const lastUser = items\.map/, "busy progress remains scoped to the current turn");
  assert.match(timeline, /groupConversationItems\(items\)/, "technical events are projected into a separate execution log");
  assert.match(timeline, /className="execution-log"/, "execution evidence remains available on demand");
  assert.match(timeline, /executionViewShowsLog\(displayMode\)/);
  assert.match(timeline, /open=\{executionViewExpandsLog\(displayMode\) \? true : undefined\}/);
  assert.match(timeline, /executionViewShowsUsage\(displayMode\)/);
  assert.match(app, /displayMode=\{executionViewMode\}/);
  assert.match(app, /EXECUTION_VIEW_PREFERENCE_KEY/);
  assert.doesNotMatch(timeline, /kind === "reasoning"|className="reasoning"/, "private reasoning has no reveal surface");
  const reasoningEvent = app.match(/case "event\.reasoning":([\s\S]*?)break;/)?.[1] ?? "";
  assert.match(reasoningEvent, /never enter renderer transcript state/);
  assert.doesNotMatch(reasoningEvent, /push\(/, "legacy reasoning events are discarded at the renderer boundary");
  assert.match(timeline, /className=\{`task-progress \$\{visibleTask\.state\}`\}/, "typed task checkpoints drive a concise status surface");
  assert.match(timeline, /userVisibleTaskText\(/, "renderer routing envelopes never leak into task progress");
  assert.match(timeline, /checkpoint\.blockReason/, "the persisted blocker is rendered instead of inferred from chat prose");
  assert.match(timeline, /checkpoint\.nextStep/, "paused and blocked work exposes its resumable next action");
  assert.match(timeline, /className="task-manual-action"/, "external checkpoints render a structured action card");
  assert.match(timeline, /copyTextToClipboard\(/, "external commands can be copied without being executed");
  assert.doesNotMatch(timeline, /(?:invoke|Command|exec|spawn)\([^\n]*manualCommand/, "the renderer never executes a supplied manual command");
  assert.match(timeline, /manualAction\?\.verifyCommand/, "external checkpoints can expose a separate non-destructive verification command");
  assert.match(timeline, /knownManualActionHintKeys/, "known external failure modes receive focused recovery hints");
  assert.match(timeline, /<abbr title=\{hint\.detail\}>/, "command flags expose inline explanations");
  assert.match(timeline, /onContinueTask\(resumePhrase\)/, "the explicit recovery phrase resumes the checkpoint");
  assert.match(css, /\.task-manual-command pre/);
  assert.match(app, /taskState=\{taskStates\[active\]\}/, "the current session owns the displayed task checkpoint");
  assert.match(timeline, /<pre key=\{index\} className="diff">/);
  assert.match(diff, /flex:\s*0 0 auto\s*;/, "diff cards cannot be flex-shrunk until their body disappears");
  assert.match(diff, /min-height:\s*3\.5rem\s*;/);
  assert.match(diff, /max-height:\s*min\(48vh,\s*420px\)\s*;/);
  assert.match(diff, /overflow:\s*auto\s*;/, "long or wide diffs remain scrollable inside the card");
  assert.match(diff, /white-space:\s*pre\s*;/, "unified diff alignment is preserved");
});

test("Agent details is persistent and history stays named, counted, and recoverable", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const contact = readFileSync(`${root}/src/AgentContact.tsx`, "utf8");
  const details = readFileSync(`${root}/src/AgentDetailsDrawer.tsx`, "utf8");
  const css = readFileSync(`${root}/src/ConversationWorkspace.css`, "utf8");
  assert.match(app, /onDetails=\{\(\) => openAgentDetails\(agent\.ref\)\}/);
  assert.match(contact, /className="inbox-contact-details"/);
  assert.match(contact, /详情与历史|Details and history/);
  assert.match(details, /聊天历史|Chat history/);
  assert.match(details, /\$\{historyCount\} 段对话记录/);
  const detailsRule = css.slice(css.indexOf(".inbox-contact-details {"), css.indexOf(".inbox-contact-details:hover"));
  assert.match(detailsRule, /display:\s*grid\s*;/);
  assert.doesNotMatch(detailsRule, /opacity:\s*0\s*;/, "details must not require mouse hover");
  assert.match(app, /setWorkbenchInboxTarget\(\{ kind: "agent", id: detailsAgent\.ref \}\)/);
});

test("Agent execution settings inherit Space defaults and stay company-governed", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const editor = readFileSync(`${root}/src/AgentProfileEditor.tsx`, "utf8");
  const css = readFileSync(`${root}/src/AgentProfileEditor.css`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");

  assert.match(client, /execution\?: \{ model\?: string \| null; reasoningEffort\?: string \| null \}/);
  assert.match(client, /defaultModel\?: string;[\s\S]*defaultReasoningEffort\?: string \| null/);
  assert.match(app, /modelEntries=\{activeModelInfo\?\.entries\}/);
  assert.match(app, /onSave=\{\(profile, execution\) => void saveAgentProfile\(profile, execution\)\}/);
  assert.match(editor, /agent\.owner === "personal" && agent\.ref !== "main"/,
    "only a non-main Personal Agent may edit its local execution override");
  // Copy moved to the locale JSON in B1; the component must reference the keys.
  assert.match(editor, /t\("ws\.profile\.mainExecutionNote"\)/);
  assert.match(editor, /t\("ws\.profile\.companyExecutionNote"\)/);
  assert.match(editor, /t\("ws\.profile\.followSpaceDefaultReasoning"/);
  assert.match(editor, /t\("ws\.profile\.modelAutomatic"\)/);
  const hans = JSON.parse(readFileSync(`${root}/src/locales/zh-Hans/ws.json`, "utf8"));
  assert.match(hans["ws.profile.mainExecutionNote"], /主 Agent 始终跟随当前空间的默认连接、模型与思考强度/);
  assert.match(hans["ws.profile.companyExecutionNote"], /公司 Agent 的模型与思考强度由公司管理员在 Hara Control 统一管理/);
  assert.match(editor, /model: agentModel \|\| null,[\s\S]*reasoningEffort: agentEffort \|\| null/);
  assert.match(css, /\.agent-profile-execution-grid select \{[\s\S]*background:\s*var\(--bg\);[\s\S]*color:\s*var\(--fg\);/,
    "the Agent selectors remain legible in both light and dark themes");
});

test("session creation and rename failures stay visible instead of looking like ignored clicks", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  assert.match(app, /sessionCreatingRef\.current/, "session creation has a synchronous duplicate-click guard");
  assert.match(app, /Could not create the conversation/, "ordinary create failures reach the visible error surface");
  assert.match(app, /createdSessionListItem\(r, sessionHint\)/,
    "a successful create remains visible when an older engine omits its in-memory draft from session.list");
  assert.match(app, /The conversation was created and restored locally, but the list refresh failed/,
    "post-create refresh failures explain the recovered state instead of becoming an unhandled rejection");
  assert.match(app, /Rename failed:/, "rename RPC failures are visible");
  assert.doesNotMatch(app, /renameSession\(editingId, editTitle\.trim\(\)\)\.catch\(\(\) => \{\}\)/,
    "rename failure is not swallowed");
});

test("an empty extension screen exposes the focused workbench tool launcher", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const dock = readFileSync(`${root}/src/ExtensionDock.tsx`, "utf8");

  assert.match(app, /activeSession && contextExtensionTabs\.length === 0[\s\S]*<ExtensionViewLauncher/);
  assert.match(app, /const extensionAddItems = activeSession[\s\S]*id: "terminal" as const[\s\S]*id: "browser" as const[\s\S]*id: "files" as const/);
  assert.doesNotMatch(app, /id: "workforce" as const|AGENT_OFFICE_CAPABILITY|openAgentOffice|offerWorkforceForSession/);
  assert.match(app, /<AgentPicker[\s\S]*currentAgentRef=\{activeSession\?\.agentRef\}/, "the Agent roster remains visible before a session exists");
  assert.match(dock, /export function ExtensionViewLauncher/);
  assert.match(dock, /role="menu"/);
  assert.match(dock, /event\.key !== "Escape"/);
  assert.match(dock, /triggerRef\.current\?\.focus\(\)/);
});

test("presentation preview races recover latest state and expose only localized copy", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const surface = readFileSync(`${root}/src/presentation-surface.ts`, "utf8");
  const i18n = readFileSync(`${root}/src/i18n.ts`, "utf8");

  assert.match(surface, /HARA_CONFLICT_ERROR_CODE = -32005/);
  assert.match(surface, /revisionId = undefined/);
  assert.match(surface, /presentationErrorKey/);
  assert.match(app, /loadPresentationSurface\(/);
  assert.match(app, /makeT\(locale\)\(presentationErrorKey\(error\)\)/);
  assert.match(app, /presentationErrorKey\(error, "presentationVerifyFailed"\)/);
  assert.match(app, /presentationErrorKey\(error, "presentationExportFailed"\)/);
  assert.match(app, /presentationErrorKey\(error, "presentationSaveFailed"\)/);
  assert.doesNotMatch(app, /Presentation revision changed before this tab could load/);
  assert.doesNotMatch(app, /Presentation preview does not match this tab's revision/);
  assert.doesNotMatch(app, /setErr\([^\n]*the Artifact changed before the Desktop preview/);
  assert.match(i18n, /presentationReloadedLatest: "预览生成期间演示文稿出现了新版本/);
  assert.match(i18n, /presentationRevisionChanged: "Desktop 准备预览时演示文稿又更新了/);
  assert.match(i18n, /presentationVerifyFailed: "Desktop 暂时无法校验这份演示文稿/);
  assert.match(i18n, /presentationExportFailed: "Desktop 暂时无法导出这份演示文稿/);
  assert.match(i18n, /presentationSaveFailed: "Desktop 暂时无法保存这个演示版本/);
});

test("external and not-yet-classified sessions never duplicate channel system notifications", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const notificationBranch =
    app.match(/const s = sessionsRef\.current\.find\(\(x\) => x\.id === e\.sessionId\);([\s\S]*?)\n\s*}\n\s*}\n\s*break;/)?.[1] ?? "";

  assert.match(notificationBranch, /if \(s && !isAutomated\(s\) && \(spaceAvailability === "current" \|\| spaceAvailability === "switchable"\)\)/);
  assert.match(notificationBranch, /sessionSpaceAvailability\(s, directory\)/, "an orphaned Space must not advertise an impossible notification target");
  assert.doesNotMatch(
    notificationBranch,
    /!s \|\| !isAutomated\(s\)/,
    "an unknown gateway session must fail closed instead of being mistaken for a local manual task",
  );
  assert.match(notificationBranch, /sendNotification\(crossSpace[\s\S]*title: `Hara · \$\{spaceName\}`/);
  assert.match(notificationBranch, /另一个空间中的任务已完成。切换到该空间后查看结果。/);
  assert.match(
    notificationBranch,
    /crossSpace[\s\S]*\? \{[\s\S]*切换到该空间后查看结果[\s\S]*: \{ title: s\.title \|\| "Hara", body: \(e\.reply/,
    "only the active Space may put reply text in a system notification",
  );
});

test("automation is one guided control console with local-only status refresh", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const automation = readFileSync(`${root}/src/Automations.tsx`, "utf8");
  const automationCss = readFileSync(`${root}/src/Automations.css`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");

  assert.match(app, /<AutomationSidebar/);
  assert.match(app, /<AutomationsPage/);
  assert.doesNotMatch(app, /jobForm|className="jobtable"/, "the legacy duplicate task editor and table are gone");
  assert.match(
    app,
    /const automationContent[\s\S]*?<AutomationsPage[\s\S]*?add=\{undefined\}[\s\S]*?update=\{undefined\}[\s\S]*?toggle=\{undefined\}[\s\S]*?delete=\{undefined\}[\s\S]*?install=\{undefined\}/,
    "cross-colleague automation view stays read-only; colleague management owns edits",
  );
  assert.match(
    app,
    /const automationContent[\s\S]*?run=\{undefined\}[\s\S]*?openReplay=\{openAutomationReplay\}[\s\S]*?onManage=\{settingsAutomationOpen \? undefined : \(\) => \{ openAutomations\(autoView\); \}\}/,
    "the optional pinned monitor shares results and routes management to Settings",
  );
  assert.match(app, /className="automation-settings-surface">\{automationContent\}/);
  assert.match(
    app,
    /window\.setInterval\(\(\) => void refreshAuto\(\), 30_000\)/,
    "task status refreshes from the authenticated local serve connection",
  );
  assert.match(app, /Refreshing it on focus and every 30 seconds[\s\S]*without consuming model tokens/);
  for (const method of ["automation.validate", "automation.update", "automation.run", "automation.scheduler.install"]) {
    assert.match(client, new RegExp(method.replace(".", "\\.")));
  }
  assert.match(automation, /onContextMenu=\{onOpenMenu \? \(event\) => onOpenMenu\(event, job, true\) : undefined\}/);
  assert.match(automation, /export function automationMenuPosition/);
  assert.match(automation, /useLayoutEffect\(\(\) => \{[\s\S]*repositionMenu\(\)/,
    "the rendered menu is measured before paint instead of trusting a fixed estimated height");
  assert.match(automation, /window\.addEventListener\("resize", reposition\)[\s\S]*window\.addEventListener\("scroll", reposition, true\)/,
    "an open action menu is repositioned when a small window or scrolling changes its viewport bounds");
  assert.match(automation, /setEditor\(\{ kind: "duplicate", job \}\)/);
  assert.match(app, /openDialog\(\{[\s\S]*directory: true,[\s\S]*multiple: false/);
  assert.match(automation, /pickDirectory\(values\.cwd\.trim\(\) \|\| undefined\)/);
  assert.match(automation, /className="hara-automation-directory-button"/);
  assert.match(
    automationCss,
    /\.hara-automation-dialog \{[\s\S]*height:\s*min\(820px, calc\(100vh - 48px\)\)[\s\S]*grid-template-rows:\s*auto minmax\(0, 1fr\)/,
    "the dialog owns a bounded viewport row so its action footer cannot leave the screen",
  );
  assert.match(
    automationCss,
    /\.hara-automation-editor \{[\s\S]*grid-template-rows:\s*minmax\(0, 1fr\) auto[\s\S]*min-height:\s*0[\s\S]*height:\s*100%/,
    "long task instructions scroll in the editor panel while the footer stays reachable",
  );
  assert.match(automation, /body = copy\.schedulerUnsupportedBody/);
  assert.match(automation, /scheduler\?\.supported === false\) return "manual"/);
  assert.match(automation, /tone = "warning";[\s\S]*title = copy\.schedulerUnsupported/);
  assert.match(automationCss, /\.hara-automation-status\.is-manual[\s\S]*var\(--automation-warning\)/);
  assert.match(automation, /<DeleteDialog/);
  assert.match(automation, /buildAutomationSchedule\(scheduleDraft\(values\)\)\.spec/);
  assert.match(
    automation,
    /function unchangedPastOneShotSpec[\s\S]*state\.kind !== "edit"[\s\S]*editorRunAtValue\(originalMillis\) === values\.runAt/,
    "an unchanged completed one-shot remains editable without allowing arbitrary past schedules",
  );
  assert.match(
    automation,
    /scheduleError instanceof AutomationScheduleError[\s\S]*scheduleError\.code === "PAST_TIME"[\s\S]*unchangedPastOneShotSpec/,
  );
  assert.match(automation, /schedule: buildSchedule\(values, state\)/);
  assert.match(
    automation,
    /<code>\{scheduleSpec \|\| "—"\}<\/code>/,
    "invalid schedule previews stay inert instead of throwing during render",
  );
  assert.match(automation, /deliveryTarget:\s*""/, "saved delivery destinations are write-only in the editor");
  assert.match(
    automation,
    /const savedDeliverMode = kind === "edit" \? job\?\.deliverMode \?\? job\?\.delivery\?\.mode : undefined/,
    "duplicating a task cannot imply that its private write-only destination was copied",
  );
  assert.match(
    automation,
    /hasSavedDelivery[\s\S]*draft\.clearDeliver = true[\s\S]*draft\.deliverMode = values\.deliverMode/,
    "editing can clear a private target or change its policy without reading the target back",
  );
  assert.match(
    automation,
    /const savedTimezone = state\.kind === "edit"[\s\S]*const timezoneInput = timezone \|\| \(timezoneApplies && savedTimezone \? "" : undefined\)/,
    "clearing an existing cron timezone produces an explicit empty-string update",
  );
  assert.match(automation, /timezone: timezone \|\| undefined,[\s\S]*tz: timezoneInput/);
  assert.match(client, /tz !== undefined \? \{ tz \} : \{\}/);
  assert.match(
    app,
    /await client\.validateAutomationSchedule\(pending\.draft\.schedule, pending\.draft\.tz\);\s*await client\.addAutomationDraft\(\{ \.\.\.pending\.draft, mode: "print", ownerBotId: pending\.agentRef, sessionId: pending\.sessionId \}\)/,
    "colleague schedules are engine-validated before they are persisted with their owner",
  );
  assert.match(
    app,
    /await client\.validateAutomationSchedule\(schedule, tz, job\.id\);\s*await client\.updateAutomation\(job\.id, \{ name, schedule, task, mode: "print", cwd: job\.cwd, tz, ownerBotId: activeAgent\.ref \}\)/,
    "colleague schedule edits are engine-validated against their existing task and owner",
  );
  assert.match(
    automation,
    /const succeeded =[\s\S]*?await perform\([\s\S]*?if \(succeeded\) setEditor\(null\)/,
    "a rejected Engine validation keeps the create/edit dialog open",
  );
  assert.match(
    automation,
    /<AutomationEditor[\s\S]*?error=\{operationError\}/,
    "the Engine's delivery-contract error is passed into the task editor",
  );
  assert.match(
    automation,
    /className="hara-automation-form-error" role="alert"/,
    "the Engine's delivery-contract error is visible inside the task editor",
  );
  assert.match(automation, /if \(hasSavedDelivery\) draft\.clearDeliver = true/);
  assert.match(client, /updateAutomation\(idJob: string, input: AutomationDraftInput\)[\s\S]*?"automation\.update", \{[\s\S]*?\.\.\.input/);
  assert.match(client, /if \(!result\.ok\) throw new Error/);
  assert.match(client, /nextRunDeferred\?: boolean/);
  assert.match(client, /interface AutomationRunInfo[\s\S]*status\?: CronJobStatus[\s\S]*error\?: string/);
  assert.match(
    automation,
    /const jobsById = useMemo[\s\S]*const latestRunIdsByJob = useMemo/,
    "automation rows index jobs once and identify only the newest occurrence per job",
  );
  assert.match(
    automation,
    /resolveAutomationRun\([\s\S]*latestRunIdsByJob\.get\(run\.jobId\) === run\.id[\s\S]*run\.summary \|\| presentation\.error/,
    "the latest legacy occurrence can show the job's focused error while historical rows stay independent",
  );
  assert.match(
    automation,
    /job\.nextRunDeferred \? copy\.nextRunDeferred : copy\.noNextRun/,
    "a bounded preview timeout is shown as still calculating, not as a task with no schedule",
  );
  assert.match(automation, /job\?\.deliverMode \?\? job\?\.delivery\?\.mode/);
  assert.match(automation, /alertAfter: String\(job\?\.alertAfter \?\? 3\)/);
  assert.doesNotMatch(
    automation,
    /return job\.deliver;/,
    "a stored webhook or channel target is never rendered back into the task list",
  );
});

test("colleague chat keeps its inspector and opens app settings above the live shell", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const shell = readFileSync(`${root}/src/SoftDarkShell.css`, "utf8");
  assert.match(app, /items=\{railItems\.filter\(\(item\) => item\.id !== "core\.tasks"\)\}/);
  assert.match(app, /\{colleagueManagePanel\}[\s\S]*?\{settingsOpen && \(/);
  assert.match(app, /className="soft-dark-settings-dialog" role="dialog" aria-modal="true"/);
  assert.match(app, /if \(z === "settings"\)[\s\S]*?setSettingsOpen\(true\);[\s\S]*?return true;/);
  assert.match(shell, /--bg:#0d0915/);
  assert.match(shell, /--bg:#f5f3ff/);
  assert.match(shell, /\.conversation-first \.colleague-manage/);
});

test("typed task lifecycle drives status while conversation and execution inputs stay separate", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const lifecycle = readFileSync(`${root}/src/task-lifecycle.ts`, "utf8");
  const i18n = readFileSync(`${root}/src/i18n.ts`, "utf8");

  assert.match(client, /capabilities\?: \{ methods\?: string\[\]; events\?: string\[\]; features\?: string\[\] \}/);
  assert.match(client, /this\.events = new Set\(result\.capabilities\?\.events \?\? \[\]\)/);
  assert.match(client, /this\.features = new Set\(result\.capabilities\?\.features \?\? \[\]\)/);
  assert.match(client, /supportsEvent\(event: string\)/);
  assert.match(client, /supportsFeature\(feature: string\)/);
  assert.match(client, /submit\([\s\S]*"session\.submit"/, "the client exposes atomic start-or-steer input routing");
  assert.match(client, /"session\.steer"/);
  assert.match(app, /const atomicSubmit = c\.supports\("session\.submit"\)/);
  assert.match(app, /let pendingModelRoute = modelChange === "deferred"[\s\S]*stagedModelChangesRef\.current\[sessionId\]/);
  assert.match(app, /c\.submit\(sessionId, wireText, attachmentIntents, \{[\s\S]*mode: atomicSubmitMode,[\s\S]*expectedModel: pendingModelRoute\.model,[\s\S]*expectedEffort: pendingModelRoute\.effort/);
  assert.match(app, /submission\.reason === "configuration_mismatch"[\s\S]*await flushStagedModelChange\(sessionId\)/);
  assert.match(
    app,
    /const reportedTurnStillLive = Boolean\([\s\S]*localTurnId === submission\.activeTurnId[\s\S]*taskStateIsLive\(localTaskState\.state\)/,
    "a late Core rejection waits only for the exact turn Desktop still observes",
  );
  assert.match(
    app,
    /busy\[sessionId\][\s\S]*attachments\.length > 0[\s\S]*!clientRef\.current\?\.supports\("session\.submit"\)/,
    "new engines submit busy attachment input to Core so only a genuinely active turn queues it",
  );
  assert.match(app, /case "event\.task_state"/);
  assert.match(i18n, /always: "Always allow here"/);
  assert.match(i18n, /always: "在此项目始终允许"/);
  assert.match(app, /allowAlways: e\.allowAlways === true/);
  const timeline = readFileSync(`${root}/src/ConversationTimeline.tsx`, "utf8");
  assert.match(timeline, /allowAlways !== false/);
  assert.match(app, /client\.supportsEvent\("event\.task_state"\)/);
  assert.match(app, /await c\.steer\(sessionId, wireText, turnId\)/);
  assert.match(app, /const live = taskStateIsLive\(e\.state\)/);
  assert.match(app, /interface QueuedInput[\s\S]*attachments\?: ComposerAttachment\[\]/);
  assert.match(app, /next\.attachments,[\s\S]*recordUser: next\.recorded !== true/);
  assert.match(app, /queueRef\.current = next;[\s\S]*return next;/);
  assert.match(app, /const BUSY_SEND_RETRIES = 4/);
  assert.match(app, /busyAttempt < BUSY_SEND_RETRIES[\s\S]*window\.setTimeout/);
  assert.match(app, /if \(!live\) \{\s*setSessionBusy\(sessionId, false\)/);
  assert.match(app, /const retryQueuedInput = useCallback/);
  assert.match(app, /const currentTurnId = activeTurnsRef\.current\[sessionId\]/);
  assert.match(app, /if \(!live\) \{\s+await sendText\(sessionId, text, undefined, \{ wireText \}\);\s+return "sent";/, "a late stale-steer rejection starts a fresh turn with the submitted work-object target");
  assert.match(
    app,
    /updateComposerDraft\(sessionId, \(draft\) => \(\{[\s\S]*appendComposerAttachments\(attachments, draft\.attachments\)/,
    "failed composer sends restore the original session's text and attachments",
  );
  assert.match(
    app,
    /const submission = await sendText\(sessionId, text, attachments\);[\s\S]*if \(submission === "failed"\)[\s\S]*appendComposerAttachments\(attachments, draft\.attachments\)/,
    "authoritative Serve validation failures also restore attachment drafts",
  );
  assert.match(app, /answered: "expired"/, "turn end retires legacy approvals");
  assert.match(app, /requeueFrontOnBusy: true/, "a drained message retains FIFO order if the engine is still busy");
  assert.match(app, /position === "front" \? \[input, \.\.\.current\]/);
  assert.match(app, /!attachedSessionsRef\.current\.has\(sessionId\)[\s\S]*const resumed = await c\.resumeSession\(sessionId, defaultApproval \|\| undefined\)/, "cold sends attach persisted sessions first with the legacy approval migration hint");
  assert.match(app, /resolveOptimisticUser\(items, removed\.id, false\)/, "canceling a queue item removes its never-persisted optimistic transcript entry");
  assert.match(app, /persistedUserTurnsFrom\(items, i\)/, "rewind counts only server-persisted user turns");
  assert.match(app, /const pendingSendDispatchesRef = useRef/, "accepted sends are tracked until their matching turn settles");
  assert.match(
    app,
    /const setSessionBusy = useCallback[\s\S]*busyRef\.current = next;\s*setBusy\(next\)/,
    "the execution lock becomes visible synchronously across all composers",
  );
  assert.match(
    app,
    /case "event\.turn_start"[\s\S]*dispatch\.turnId = e\.turnId/,
    "a send binds its optimistic message to the turn that actually accepted it",
  );
  assert.match(
    app,
    /case "event\.turn_end"[\s\S]*dispatch\.completed = true;[\s\S]*resolvePendingUser\(e\.sessionId, dispatch\.pendingId, true\)/,
    "a failed model/tool turn still makes the accepted user message durable and rewindable",
  );
  assert.match(
    app,
    /const pending = queueRef\.current\[e\.sessionId\][\s\S]*setSessionBusy\(e\.sessionId, true\)[\s\S]*setTimeout/,
    "the next queued turn holds the local execution lock during its drain handoff",
  );
  const retryStart = app.indexOf("const retryQueuedInput = useCallback");
  const retryEnd = app.indexOf("/** Submit against the authoritative execution plane", retryStart);
  const retryFlow = app.slice(retryStart, retryEnd);
  assert.ok(
    retryFlow.indexOf("await c.resumeSession(sessionId, defaultApproval || undefined)") <
      retryFlow.indexOf("latest.filter"),
    "a reconnect retry attaches the persisted session before removing its queue item",
  );
  assert.match(
    retryFlow,
    /restoreAuthoritativeConversation\(\s*conversationHistory\(resumed\.history\)/,
    "reconnect hydration replaces partial local output with authoritative serve history",
  );
  assert.match(
    app,
    /catch \(steerError: any\)[\s\S]*const currentTurnId = activeTurnsRef\.current\[sessionId\][\s\S]*if \(!live\) \{\s*busyAttempt = 0;\s*nextLogicalAttempt\(\);\s*continue;/,
    "a late fallback-steer BUSY response rechecks live state and retries as a fresh send",
  );
  assert.match(
    app,
    /const answer = async[\s\S]*if \(!c\?\.connected\) \{\s*throw new Error/,
    "disconnected approvals fail visibly instead of being marked as accepted",
  );
  assert.match(app, /hydrateLegacyTaskState\(c, id, r\.task\)/, "legacy resume status reaches the task projection");
  assert.match(app, /attachedSessionsRef\.current\.clear\(\)/, "a new serve connection invalidates old live attachments");
  assert.match(app, /displayHistoryText\(m\.text\)/, "resumed history hides internal steering wrappers");
  assert.match(app, /isInternalUserText\(message\.text\)/, "resumed history hides provider-only reminder envelopes");
  assert.doesNotMatch(app, /notePet|removePet|petChatApprovalRef/, "task lifecycle no longer depends on a desktop pet projection");
  assert.match(app, /activeTurnsRef\.current = \{\}/, "disconnect clears stale execution identity");
  assert.match(lifecycle, /return state === "running" \|\| state === "waiting"/);
});

test("the model picker stages busy selections and confirms them before the next turn", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");

  assert.match(client, /listModels\(opts\?: \{ sessionId\?: string; cwd\?: string \}\)/);
  assert.match(client, /effort: string \| null/);
  assert.match(app, /refreshModelInfo\(\{ sessionId: active \}\)/, "active-session changes request a scoped catalog");
  assert.match(
    app,
    /const flushStagedModelChange = useCallback[\s\S]*client\.setSessionModel\(\s*sessionId,\s*staged\.model,\s*staged\.effort \|\| undefined[\s\S]*refreshModelInfo\(\{ sessionId \}\)/,
    "the latest staged model and effort are validated by Serve before the authoritative catalog refreshes",
  );
  assert.match(app, /\[opts\.sessionId!\]: info\.effort \?\? ""/, "the server's per-session effort replaces stale UI state");
  assert.match(app, /MODEL_CHANGE_BUSY_RETRY_DELAYS_MS/, "the turn-end BUSY handoff has a hard retry bound");
  assert.match(app, /if \(!live\) void flushStagedModelChange\(e\.sessionId\)/);
  const sendStart = app.indexOf("const sendText = useCallback");
  const sendEnd = app.indexOf("const retryQueuedInput = useCallback", sendStart);
  const sendFlow = app.slice(sendStart, sendEnd);
  assert.ok(
    sendFlow.indexOf("await flushStagedModelChange(sessionId)") < sendFlow.indexOf("await c.submit(sessionId"),
    "a fresh or queued send cannot overtake the staged model change",
  );
  const modelToolbarStart = app.indexOf('className={`model-pill');
  const modelToolbarEnd = app.indexOf("{(() => {", modelToolbarStart);
  const modelToolbar = app.slice(modelToolbarStart, modelToolbarEnd);
  assert.doesNotMatch(
    modelToolbar,
    /disabled=\{!!busy\[active\]\}/,
    "model and thinking controls stay interactive while the current turn runs",
  );
  assert.match(modelToolbar, /model-next-turn/);
  assert.match(modelToolbar, /本轮继续使用/);
  assert.match(modelToolbar, /onChange=\{\(e\) => void changeModel\(undefined, e\.target\.value\)\}/);
  assert.match(client, /currentAvailable\?: boolean/);
  assert.match(client, /recommendedModel\?: string/);
  assert.match(app, /activeModelInfo\?\.currentAvailable === false/);
  assert.match(app, /!activeModelUnavailable[\s\S]*composerCanSend/, "a stale session model cannot dispatch from the composer");
  assert.match(app, /切换到 \$\{activeModelInfo\.recommendedModel\}/, "the live-authorized replacement is a one-click action");
  assert.match(app, /activeSession && activeModelInfo\?\.currentAvailable !== false/, "a removed model is not presented as a normal picker option");
});

test("the composer keeps the global route implicit and exposes conversation overrides on demand", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");

  assert.match(app, /默认继承全局模型连接/);
  assert.match(app, /"运行设置"\s*:\s*"Runtime"/);
  assert.match(app, /"本对话已固定"\s*:\s*"Pinned here"/);
  assert.doesNotMatch(app, /<span className="model-pill-main">\{displayedModel\}<\/span>/);
});

test("settings use shared page templates and keep Desktop, engine, and update state distinct", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const settings = readFileSync(`${root}/src/SettingsUI.tsx`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const daylight = readFileSync(`${root}/src/theme-light.css`, "utf8");
  const nativeHost = readFileSync(`${root}/src-tauri/src/lib.rs`, "utf8");

  assert.match(settings, /export function SettingsPage/);
  assert.match(settings, /export function SettingsCard/);
  assert.match(settings, /export function SettingsItem/);
  assert.match(settings, /export function SettingsNotice/);
  assert.match(settings, /htmlFor=\{htmlFor\}/, "shared rows can expose a real label to form controls");
  assert.match(settings, /tone === "warning" \|\| tone === "error" \? "alert"/);
  assert.match(app, /const updateVersion = useDesktopVersion\("legacy"\);[\s\S]*const desktopVersion = updateVersion\.info\?\.desktop/);
  assert.match(app, /title=\{t\("desktopVersion"\)\}/);
  assert.match(app, /t\("engineVersion"\)/);
  assert.match(app, /invoke<CommandLineHaraStatus>\("synchronize_command_line_hara"\)/);
  assert.match(app, /invoke<CommandLineHaraStatus>\("inspect_command_line_hara"\)/);
  assert.match(app, /invoke<CommandLineHaraStatus>\("install_command_line_hara"\)/);
  assert.match(app, /commandLineHara\.current && commandLineHara\.managed[\s\S]*t\("cliCurrent"\)/);
  assert.match(app, /commandLineHara\?\.current[\s\S]*t\("cliManage"\)/);
  assert.match(app, /commandLineHara\.installed[\s\S]*t\("cliUpdate"\)/);
  assert.match(app, /~\/\.hara\/bin\/hara/);
  assert.match(app, /classifyEngineVersion\(server\?\.version \?\? "", BUNDLED_ENGINE_VERSION\)/);
  assert.match(app, /engineVersionState === "older" \|\| engineVersionState === "incompatible"/);
  assert.match(app, /className="engine-version-alert"[\s\S]*t\("engineMismatchBannerTitle"\)[\s\S]*restartBundledEngine\(\)/,
    "a mixed dev or stale engine is explained and recoverable outside Settings");
  assert.match(css, /\.engine-version-alert[\s\S]*position:\s*absolute/,
    "the compatibility warning does not create a third application column");
  assert.match(daylight, /html\[data-theme="light"\] \.engine-version-alert[\s\S]*background:/,
    "the compatibility warning remains readable in the user's light theme");
  assert.match(app, /engineVersionState === "newer"[\s\S]*<SettingsNotice tone="neutral"/);
  assert.doesNotMatch(app, /server\.version === BUNDLED_ENGINE_VERSION/, "engine health is not a raw string comparison");
  assert.match(app, /<ProviderSettings\s+embedded/, "the default provider page uses the shared settings shell");
  assert.doesNotMatch(app, /<OrganizationSettings/, "enterprise routes live in the model switchboard instead of a detached card");
  assert.match(app, /<GatewaySettings client=\{clientRef\.current\} locale=\{locale\}/);
  assert.match(app, /t\("restartNow"\)/);
  assert.match(app, /await candidate\.download\(\(event\) => \{[\s\S]*setUpdAvail\(""\)/, "ready and available update states cannot conflict");
  assert.doesNotMatch(app, /downloadAndInstall/, "the updater must not install while the Windows sidecar is running");
  assert.match(app, /setUpdateTone\("error"\)/, "updater failures render as errors");
  assert.match(app, /desktopUpdateIsSnoozed\(candidate\.version\)[\s\S]*setUpdateNoticeVisible\(true\)/, "launch checks surface a visible in-app update guide");
  assert.match(app, /UPDATE_SNOOZE_MS = 24 \* 60 \* 60 \* 1_000/, "later snoozes one version instead of permanently hiding updates");
  assert.match(app, /event\.event === "Progress"[\s\S]*event\.data\.chunkLength/, "background downloads expose real progress");
  assert.match(app, /invoke<DesktopUpdateStorageStatus>\("inspect_desktop_update_storage"\)/, "launch inspects Windows updater leftovers");
  assert.match(app, /invoke<DesktopUpdateStorageStatus>\("clean_desktop_update_storage"\)/, "settings expose bounded cleanup of Hara updater leftovers");
  assert.match(app, /updateStorage\.managedEntries[\s\S]*formatStorageBytes\(updateStorage\.managedBytes, locale\)/, "settings show verified Hara-only staging usage before cleanup");
  assert.match(app, /updateStoragePathHint/, "the UI distinguishes Windows temporary storage from the install drive");
  assert.match(nativeHost, /WINDOWS_UPDATE_STAGING_AUTOCLEAN_AGE/, "startup cleanup keeps an age floor around active installers");
  assert.match(nativeHost, /metadata_is_reparse_point/, "cleanup rejects links and Windows reparse points");
  assert.match(nativeHost, /WINDOWS_UPDATE_STAGING_FILE_LIMIT/, "cleanup remains shallow and bounded");
  assert.match(app, /setSetSec\("engine"\)[\s\S]*setZone\("settings"\)/, "update details route to the existing update settings");
  assert.match(app, /updateNoticeReadyBody/, "the ready state explains that Desktop and its managed CLI update together");
  assert.match(css, /\.desktop-update-notice/);
  assert.match(css, /\.desktop-update-progress/);
  const settingsNavigation = readFileSync(`${root}/src/SettingsNavigation.tsx`, "utf8");
  assert.match(settingsNavigation, /role="group" aria-labelledby=/, "settings navigation groups have accessible names");
  assert.match(app, /htmlFor="hara-default-approval"/);
  assert.match(app, /id="hara-default-approval"/);
  assert.match(app, /clientRef\.current\?\.supports\("session\.set-approval"\)/, "the composer feature-detects per-conversation permission switching");
  assert.match(app, /className=\{`approval-select/, "the active conversation exposes its current permission mode beside model controls");
  assert.match(app, /resumeSession\(id, defaultApproval \|\| undefined\)/, "legacy conversations migrate the user's explicit Desktop approval default once");
  assert.match(app, /rememberSessionApproval\(sessionId, resumed\.approval\)/, "reconnects render the approval mode restored by Serve");
  assert.match(css, /\.approval-select\.is-full-auto/, "full-auto remains visually distinguishable without a blocking modal");
  assert.match(css, /\.settings-page-head/);
  assert.match(css, /\.settings-card/);
  assert.match(css, /\.setnav-label/);
  const selectedNav = css.match(/\.setnav\.on \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.match(selectedNav, /color:\s*var\(--accent-strong\)/);
  assert.match(selectedNav, /background:\s*var\(--surface-selected\)/);
  const luminance = (hex) => {
    const channels = hex.match(/../g).map((part) => Number.parseInt(part, 16) / 255);
    const linear = channels.map((channel) =>
      channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const tokenHex = (source, token) => source.match(new RegExp(`${token}:\\s*#([0-9a-f]{6})`, "i"))?.[1];
  for (const [name, source] of [["night", css], ["daylight", daylight]]) {
    const selectedColor = tokenHex(source, "--accent-strong");
    const selectedBackground = tokenHex(source, "--surface-selected");
    assert.ok(selectedColor && selectedBackground, `${name} selected navigation declares stable token values`);
    const foreground = luminance(selectedColor);
    const background = luminance(selectedBackground);
    const contrast = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    assert.ok(contrast >= 4.5, `${name} selected 13px navigation contrast is ${contrast.toFixed(2)}:1`);
  }
  assert.match(css, /\.board \.boardpad\.setstage/, "settings padding wins over the board's generic rule");
  assert.match(css, /@media \(max-width: 820px\)[\s\S]*\.settings-capability-list \.plug[\s\S]*flex-direction:\s*column/);
});

test("secondary work surfaces are split from startup and preload on navigation intent", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const rail = readFileSync(`${root}/src/AppRail.tsx`, "utf8");

  for (const component of [
    "AutomationSidebar",
    "AutomationsPage",
    "ExtensionDock",
    "ArtifactWorkbench",
    "PresentationWorkbench",
    "EmbeddedBrowserSurface",
    "CapabilityDirectory",
    "ProviderSettings",
    "GatewaySettings",
    "MailboxSettings",
  ]) {
    assert.match(app, new RegExp(`const ${component} = lazy\\(`));
  }
  assert.doesNotMatch(app, /DesktopCompanionSettings/, "startup no longer loads desktop-pet settings");
  assert.match(app, /const GroupsStage = lazy\(loadGroups\)/);
  assert.match(app, /warmModule\(loadAutomations\(\)\)/);
  assert.match(app, /warmModule\(Promise\.all\(\[loadOfficeHome\(\), loadArtifactWorkbench\(\), loadPresentationWorkbench\(\), loadEmbeddedBrowserSurface\(\), loadExtensionDock\(\)\]\)\)/);
  assert.match(app, /warmModule\(loadProviderSettings\(\)\)/);
  assert.match(app, /warmModule\(Promise\.all\(\[loadGatewaySettings\(\), loadMailboxSettings\(\)\]\)\)/);
  assert.ok(/onIntent=\{preloadSettingsSection\}/.test(app), "the settings navigation preserves intent preloading");
  const settingsNavigation = readFileSync(`${root}/src/SettingsNavigation.tsx`, "utf8");
  assert.match(settingsNavigation, /onMouseEnter=\{\(\) => onIntent\(item\)\}/);
  assert.match(settingsNavigation, /onFocus=\{\(\) => onIntent\(item\)\}/);
  assert.match(rail, /onMouseEnter=\{\(\) => onIntent\(item\.id\)\}/);
  assert.match(rail, /onFocus=\{\(\) => onIntent\(item\.id\)\}/);
  assert.match(rail, /onMouseEnter=\{onIntentSettings\}/);
  assert.match(rail, /onFocus=\{onIntentSettings\}/);
});

test("the capability center owns skills without duplicating the settings navigation", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const directory = readFileSync(`${root}/src/CapabilityDirectory.tsx`, "utf8");
  const i18n = readFileSync(`${root}/src/i18n.ts`, "utf8");
  const css = readFileSync(`${root}/src/CapabilityDirectory.css`, "utf8");

  assert.match(
    app,
    /const startSkillCreation = async \(\) => \{[\s\S]*await startNewAssistantConversation\(\)[\s\S]*updateComposerDraft\(sessionId,[\s\S]*t\("skillCreationPrompt"\)/,
    "the builder starts in a fresh assistant conversation and prefills a guided request",
  );
  assert.ok(/capabilities: t\("setCapabilities"\)/.test(app), "skills and extensions retain their existing settings route");
  assert.doesNotMatch(app, /\["skills", t\(/, "skills are a capability contribution, not a peer settings destination");
  assert.doesNotMatch(app, /setSec === "skills"/);
  assert.match(app, /onCreateSkill=\{\(\) => void startSkillCreation\(\)\}/);
  assert.match(directory, /onClick=\{onCreateSkill\}/);
  assert.match(directory, /skill\.source === "project"[\s\S]*skillSourceProject/);
  assert.match(directory, /skill\.source === "global"[\s\S]*skillSourcePersonal/);
  assert.match(directory, /skill\.source === "plugin"[\s\S]*skillSourceCapability/);
  assert.match(app, /capabilityCatalogRequestRef\.current !== requestId/, "a late project skill inventory cannot replace the current capability context");
  assert.match(css, /\.capability-directory-tabs[\s\S]*overflow-x:\s*auto/);
  assert.match(css, /\.capability-skills-panel[\s\S]*gap:\s*14px/);
  assert.match(i18n, /Only after I explicitly confirm may you use skill_create/);
  assert.match(i18n, /只有我明确确认后，才可以调用 skill_create/);
  assert.match(i18n, /remove API keys, tokens, passwords/);
  assert.match(i18n, /移除 API Key、令牌、密码/);
});

test("updater restart waits for real shutdown and one-shot relaunch starts the bundled engine", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const nativeHost = readFileSync(`${root}/src-tauri/src/lib.rs`, "utf8");

  assert.match(client, /async shutdownServer\(\)[\s\S]*"server\.shutdown"/);
  assert.match(client, /await this\.waitForClose\(\)/);
  assert.match(app, /client\.supports\("server\.shutdown"\)/);
  assert.match(app, /await client\.shutdownServer\(\)/);
  assert.match(app, /invoke\("terminate_legacy_serve", \{ expectedPid: server\.pid \}\)/);
  assert.match(app, /t\("engineRestartNow"\)/);
  assert.match(app, /await waitForDiscoveryRetirement\(\)/);
  assert.doesNotMatch(app, /setTimeout\(\s*\(resolve\)\s*=>\s*resolve,\s*180\s*\)/);
  assert.match(app, /error\?\.code === SERVER_BUSY/);
  assert.match(app, /invoke<boolean>\("take_update_restart_marker"\)/);
  assert.match(app, /updateRestart \? startServer\(\) : connect\(\)/);
  assert.match(nativeHost, /fn start_serve\(\) -> Result<u32, String>/);
  assert.match(nativeHost, /fn inspect_command_line_hara\(\) -> Result<CommandLineHaraStatus, String>/);
  assert.match(nativeHost, /fn synchronize_command_line_hara\(\) -> Result<CommandLineHaraStatus, String>/);
  assert.match(nativeHost, /fn install_command_line_hara\(\) -> Result<CommandLineHaraStatus, String>/);
  assert.match(nativeHost, /replace_managed_file/);
  assert.match(nativeHost, /files_are_identical/);
  assert.match(nativeHost, /ManagedCliReceipt/);
  assert.match(nativeHost, /regular_file_sha256/);
  assert.match(nativeHost, /inspect_command_line_hara,/);
  assert.match(nativeHost, /synchronize_command_line_hara,/);
  assert.match(nativeHost, /install_command_line_hara,/);
  assert.match(nativeHost, /fn terminate_legacy_serve\(expected_pid: u32\) -> Result<\(\), String>/);
  assert.match(nativeHost, /read_private_discovery_at\(&path\)/);
  assert.match(nativeHost, /process_path_is_hara_sidecar/);
  assert.match(nativeHost, /libc::kill\(pid as i32, libc::SIGTERM\)/);
  assert.match(nativeHost, /terminate_legacy_serve,/);
  assert.match(nativeHost, /recover_discovered_serve_before_start\(\)\?/);
  assert.match(nativeHost, /SocketAddr::from\(\(\[127, 0, 0, 1\], DEFAULT_SERVE_PORT\)\)/);
  assert.match(nativeHost, /SocketAddr::from\(\([\s\S]*\[127, 0, 0, 1\],[\s\S]*0,[\s\S]*\)\)/);
  assert.match(nativeHost, /command\.args\(\["serve", "--port"/);
  assert.match(app, /const pid = await invoke<number>\("start_serve"\)/);
  assert.match(app, /if \(discovery\.pid === pid\)/, "startup ignores a stale discovery from another process");
  assert.match(app, /expectedPid !== null && d\.pid !== expectedPid/, "the final connection repeats the pid handshake");
  assert.match(app, /await connect\(pid\)/);
  assert.match(nativeHost, /fn take_update_restart_marker\(app: tauri::AppHandle\)/);
  assert.match(nativeHost, /fn restart_after_update<R: tauri::Runtime>\(app: tauri::AppHandle<R>\)/);
  assert.match(nativeHost, /arm_update_restart_marker_at/);
  assert.match(nativeHost, /app\.restart\(\)/);
  assert.match(nativeHost, /take_update_restart_marker,/);
  assert.match(nativeHost, /restart_after_update,/);

  assert.match(app, /applyDesktopUpdateHandoff\(pendingUpdate/);
  assert.match(
    app,
    /retireEngine: async \(\) => \{[\s\S]*await waitForDiscoveryRetirement\(\);[\s\S]*install: \(\) => pendingUpdate\.update\.install\(\),[\s\S]*restart: \(\) => invoke\("restart_after_update"\)/,
    "Desktop wires authenticated retirement, install, and relaunch into the tested handoff state machine",
  );
});

test("macOS Dock reopen restores or recreates the main window", () => {
  const nativeHost = readFileSync(`${root}/src-tauri/src/lib.rs`, "utf8");

  assert.match(nativeHost, /fn reopen_main_window<R: tauri::Runtime>/);
  assert.match(nativeHost, /app\.get_webview_window\("main"\)/);
  assert.match(nativeHost, /WebviewWindowBuilder::from_config\(app, &config\)/);
  assert.match(
    nativeHost,
    /#\[cfg\(not\(target_os = "macos"\)\)\][\s\S]*get_or_create_main_window\(app, software_renderer\)[\s\S]*window\.show\(\)/,
    "deferred main-window creation must also create and show the entry window on Windows and Linux",
  );
  assert.match(nativeHost, /window\s*\.unminimize\(\)/);
  assert.match(nativeHost, /window\s*\.set_visible_on_all_workspaces\(true\)/);
  assert.match(nativeHost, /window\s*\.show\(\)/);
  assert.match(nativeHost, /window\s*\.set_focus\(\)/);
  assert.match(
    nativeHost,
    /tauri::WindowEvent::Focused\(true\)[\s\S]*label == "main"[\s\S]*set_visible_on_all_workspaces\(false\)/,
    "a genuinely focused main window must return to the standard single-Space policy",
  );
  assert.match(nativeHost, /const MIN_MAIN_WINDOW_WIDTH: u32 = 720/);
  assert.match(nativeHost, /const MIN_MAIN_WINDOW_HEIGHT: u32 = 480/);
  assert.match(nativeHost, /scale_factor: monitor\.scale_factor\(\)/);
  assert.match(
    nativeHost,
    /let \(requested_width, requested_height\) = if size_is_invalid \{[\s\S]*logical_to_physical_dimension\(DEFAULT_MAIN_WINDOW_WIDTH, target\.scale_factor\)[\s\S]*logical_to_physical_dimension\(DEFAULT_MAIN_WINDOW_HEIGHT, target\.scale_factor\)/,
    "one invalid axis must restore both logical dimensions at the target display scale",
  );
  assert.match(
    nativeHost,
    /tauri::RunEvent::Reopen \{ \.\. \} => \{[\s\S]*reopen_main_window\(app\)/,
    "the macOS applicationShouldHandleReopen event must restore the main window",
  );
  assert.match(
    nativeHost,
    /tauri::RunEvent::Ready => \{[\s\S]*#\[cfg\(target_os = "macos"\)\][\s\S]*reopen_main_window\(app\)/,
    "a fresh macOS launch must recover when state restoration suppresses the configured main window",
  );
  const tauriConfig = JSON.parse(
    readFileSync(`${root}/src-tauri/tauri.conf.json`, "utf8"),
  );
  const mainWindow = tauriConfig.app.windows.find((window) => window.label === "main");
  assert.equal(
    mainWindow?.create,
    false,
    "macOS must defer main-window creation until NSApplicationDidFinishLaunching",
  );
  assert.match(nativeHost, /StateFlags::SIZE[\s\S]*StateFlags::FULLSCREEN/);
  assert.doesNotMatch(
    nativeHost,
    /with_state_flags\([\s\S]{0,500}StateFlags::VISIBLE/,
    "persisted visibility must never suppress the cold-start entry window",
  );
  assert.match(
    nativeHost,
    /#\[cfg\(target_os = "macos"\)\][\s\S]*tauri::RunEvent::WindowEvent \{[\s\S]*tauri::WindowEvent::Resized\(size\)[\s\S]*label == "main"[\s\S]*recover_main_window_if_offscreen\(&window\)/,
    "late window-state restoration must not leave an unusable on-screen main window",
  );
  assert.match(
    nativeHost,
    /tauri::WindowEvent::CloseRequested \{ api, \.\. \}[\s\S]*api\.prevent_close\(\)[\s\S]*window\.hide\(\)/,
    "the macOS red close button hides the window while explicit app quit still reaches RunEvent::Exit",
  );
});

test("cold main-window restoration reapplies bounded native minimums at its actual display scale", () => {
  const host = readFileSync(`${root}/src-tauri/src/lib.rs`, "utf8");
  const recovery = host.slice(host.indexOf("fn recover_main_window_if_offscreen"), host.indexOf("fn should_track_window_state"));
  assert.ok(recovery.includes("window.current_monitor()?") && recovery.includes("window.scale_factor()?"),
    "the window's real current display/scale must beat overlapping mixed-DPI physical rectangles");
  assert.ok(recovery.includes("window.set_min_size(Some(tauri::PhysicalSize::new("),
    "native minimum size must be reapplied after the state plugin restores cached geometry");
  assert.ok(recovery.includes("main_window_recovery(current, &work_areas, primary_work_area, current_work_area)"));
  assert.ok(host.includes(".min_inner_size(f64::from(MIN_MAIN_WINDOW_WIDTH), f64::from(MIN_MAIN_WINDOW_HEIGHT))"));
  assert.ok(host.includes("requested_width.clamp(minimum_width.min(target.rect.width), target.rect.width)"));
  assert.ok(host.includes("requested_height.clamp(minimum_height.min(target.rect.height), target.rect.height)"));
});

test("provider settings keep credentials transient and support local no-key presets", () => {
  const providerSettings = readFileSync(`${root}/src/ProviderSettings.tsx`, "utf8");
  const modelCombobox = readFileSync(`${root}/src/ModelCombobox.tsx`, "utf8");
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const preview = readFileSync(`${root}/src/ProviderSettingsPreview.tsx`, "utf8");
  const accountingDesign = readFileSync(`${root}/docs/MODEL_CONNECTION_QUOTA_FAILOVER.md`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const lightTheme = readFileSync(`${root}/src/theme-light.css`, "utf8");

  assert.match(providerSettings, /type="password"/);
  assert.doesNotMatch(providerSettings, /localStorage\.(setItem|getItem)/);
  assert.match(providerSettings, /setApiKey\(""\)/, "credential input is cleared after provider changes and save");
  assert.match(providerSettings, /endpointIdentity/, "credential reuse is bound to the exact provider endpoint");
  assert.match(providerSettings, /const personalKeyMissing = personalProvider\?\.auth === "api-key" && !apiKey\.trim\(\)/,
    "a new account always requires its own key even when another connection uses the same provider");
  assert.doesNotMatch(providerSettings, /personalCanReuseKey/, "named accounts never borrow the canonical Personal credential");
  assert.match(providerSettings, /setApiKey\(""\)[\s\S]*await client\.listProviderSettings/, "refresh clears a credential before replacing its draft");
  assert.match(providerSettings, /managedExpiryWarning/, "managed provider settings surface token lifecycle warnings");
  assert.match(providerSettings, /role="alert"/, "an expired managed token is announced accessibly");
  assert.match(providerSettings, /disabled=\{phase !== "idle"\}/, "draft fields are locked while an async connection test is in flight");
  assert.match(modelCombobox, /role="combobox"/);
  assert.match(modelCombobox, /role="listbox"/);
  assert.match(modelCombobox, /role="option"/);
  assert.match(modelCombobox, /createPortal[\s\S]*document\.body/, "the model menu escapes clipped settings cards and sibling stacking contexts");
  assert.match(modelCombobox, /position:\s*"fixed"[\s\S]*zIndex:\s*10_000/, "the floating model menu owns a viewport-level layer");
  assert.match(modelCombobox, /placeAbove = below < 160 && above > below/, "the model menu opens upward when the lower viewport cannot fit it");
  assert.match(modelCombobox, /ArrowDown[\s\S]*ArrowUp[\s\S]*Enter[\s\S]*Escape/, "the searchable model catalog is fully keyboard operable");
  assert.match(modelCombobox, /candidate\.custom/, "a typed model ID remains an explicit custom catalog choice");
  assert.match(providerSettings, /className="provider-result pending" role="status" aria-live="polite"/);
  assert.match(providerSettings, /className="provider-result ok" role="status" aria-live="polite"/);
  assert.match(providerSettings, /className="provider-result error" role="alert" aria-live="assertive"/);
  assert.doesNotMatch(app, /invoke\("write_config"/, "renderer must not bypass the serve control plane");
  assert.match(client, /settings\.providers\.list/);
  assert.match(client, /interface ProviderAccountingDescriptor[\s\S]*haraMayInferBillingFromTransportTokens: false/,
    "Desktop consumes the engine's accounting authority instead of deriving one from turn tokens");
  assert.match(client, /export interface ModelUsage[\s\S]*requests\?: number[\s\S]*lastInput\?: number[\s\S]*cachedInput\?: number/,
    "turn telemetry distinguishes cumulative model I\/O from request count, latest context, and cached input");
  assert.match(providerSettings, /accountingProviderHint:[^\n]*never derives them from conversation token counters/);
  assert.match(providerSettings, /accountingOrganizationHint:[^\n]*without applying a universal formula/);
  assert.match(providerSettings, /selectedConnectionAccounting[\s\S]*copy\.accountingLabel/,
    "each saved account exposes its own accounting authority in the connection detail");
  assert.match(client, /interface ProviderConnectionHealth[\s\S]*circuit: "closed" \| "open" \| "half_open"/,
    "Desktop consumes the engine's exact-connection circuit snapshot without any runtime key");
  assert.match(client, /interface ProviderConnection[\s\S]*capabilities\?: ProviderModelCapabilities;[\s\S]*health\?: ProviderConnectionHealth/,
    "each saved provider account carries its own model capability and health metadata");
  assert.match(providerSettings, /function ProviderConnectionDiagnostics[\s\S]*health\?\.circuit === "half_open"[\s\S]*health\?\.circuit === "open"/,
    "connection details distinguish recovery probes from an open circuit");
  assert.match(providerSettings, /capability\.tone[\s\S]*capabilityAuthorityHint/,
    "the current saved model exposes only typed capabilities and keeps unknown out of automatic switching");
  assert.match(providerSettings, /failureQuotaExhausted: "供应商报告额度已用尽"/,
    "Desktop labels allowance exhaustion only when the provider emitted that typed failure");
  assert.match(providerSettings, /health=\{selectedConnection\.health\}[\s\S]*capabilities=\{selectedConnection\.capabilities\}/,
    "the selected card renders diagnostics for that exact model connection rather than the provider family");
  assert.match(client, /saveProviderFailover\(connectionIds: string\[\][\s\S]*settings\.providers\.failover\.save/,
    "Desktop saves an explicit order of exact connection ids through the negotiated engine method");
  assert.match(providerSettings, /fallbackConnectionIds\.indexOf\(selectedConnection\.id\)[\s\S]*fallbackConnectionIds\.length >= 4/,
    "automatic fallback is opt-in per saved account and remains bounded to four connections");
  assert.match(providerSettings, /moveFallbackConnection\(fallbackConnectionIds, selectedFallbackIndex, -1\)[\s\S]*moveFallbackConnection\(fallbackConnectionIds, selectedFallbackIndex, 1\)/,
    "the user can deterministically order authorized fallback accounts");
  assert.match(providerSettings, /每条已保存连接自己的账号、接口、Key 和当前模型/,
    "the UI states that switching uses each saved connection's exact current route");
  assert.match(providerSettings, /Key 被拒或额度用尽时，只能切换到底层不同账号；同一 Key 的另一个模型不算备用账号/,
    "account-scoped failures never disguise another model on the same credential as another account");
  assert.match(providerSettings, /underlying allowance may be a provider subscription, PAYG ledger, prepaid balance/,
    "managed routes explain that Control can preserve different upstream accounting modes");
  assert.doesNotMatch(accountingDesign, /Local session\/request estimate \+ open-console link/,
    "console-only plans never present local request counters as an allowance estimate");
  assert.match(accountingDesign, /unit: string;[\s\S]*vendor subscription, a[\s\S]*PAYG gateway ledger/,
    "the design preserves provider-native units and managed upstream modes");
  assert.match(client, /settings\.providers\.test/);
  assert.match(client, /settings\.providers\.save/);
  assert.match(client, /settings\.vision\.save/);
  assert.match(client, /settings\.vision\.test/);
  assert.match(providerSettings, /const transientVisionKey = visionApiKey\.trim\(\);[\s\S]*setVisionApiKey\(""\);[\s\S]*client\.saveVisionSettings/,
    "the dedicated vision key leaves renderer state before the settings RPC");
  assert.match(providerSettings, /visionState\.authorizedModels\.includes\(visionDraft\.model\.trim\(\)\)[\s\S]*visionModelOptions\.includes\(visionDraft\.model\.trim\(\)\)[\s\S]*visionDraftAuthorized/,
    "a managed vision draft must be both image-capable and inside the server-authoritative allow-list");
  assert.match(providerSettings, /allowCustom=\{false\}/,
    "the vision picker cannot commit an arbitrary unverified model id");
  assert.match(providerSettings, /visionState\?\.usesManagedCredential \|\| visionRouteTested/,
    "every personal vision route must be verified before save; managed routes use the company allow-list");
  for (const method of ["create", "test", "use", "remove"]) {
    assert.match(client, new RegExp(`settings\\.providers\\.connections\\.${method}`));
  }
  assert.match(providerSettings, /const transientKey = input\.apiKey \?\? "";[\s\S]*setApiKey\(""\);[\s\S]*await mutateRoute\(\(\) => client\.createProviderConnection/,
    "a newly saved account removes its credential from renderer state before the RPC");
  assert.match(providerSettings, /client\.createProviderConnection/,
    "Desktop creates a distinct named connection instead of overwriting Personal");
  assert.match(providerSettings, /className="provider-add-mini personal"[\s\S]*<IconPlus size=\{15\} \/>/,
    "the add affordance remains available when personal connections already exist");
  assert.match(providerSettings,
    /view\.kind === "add-personal" && personalProvider[\s\S]*data-personal-connection-draft[\s\S]*newPersonalDraft[\s\S]*unsavedPersonalDraft/,
    "clicking add immediately inserts a selected unsaved connection row beside the editor");
  assert.match(providerSettings,
    /state\.connections\?\.length === 0 && view\.kind !== "add-personal"/,
    "the zero-connection call to action yields to the visible draft row while creation is in progress");
  assert.match(providerSettings,
    /disabled=\{!personalConnectionsSupported \|\| view\.kind === "add-personal"/,
    "the plus button cannot silently reset an in-progress draft");
  assert.doesNotMatch(providerSettings, /window\.confirm\(copy\.removePersonalConfirm\)/,
    "personal connection removal does not depend on a WebView-native confirm prompt");
  assert.match(providerSettings, /setPersonalRemoval\(selectedConnection\)[\s\S]*<PersonalConnectionRemoveDialog/,
    "the first click opens an in-app confirmation instead of deleting immediately");
  assert.doesNotMatch(providerSettings,
    /disabled=\{!!personalBusy \|\| !!organizationBusy \|\| \(selectedConnection\.active && personalSwitchLocked\)\}/,
    "being the active Personal connection never makes a removable account look undeletable");
  assert.match(providerSettings, /role="dialog"[\s\S]*aria-modal="true"[\s\S]*data-autofocus/,
    "the removal confirmation is modal, keyboard reachable, and puts safe focus on cancel");
  assert.match(providerSettings, /personalRemovalInFlight\.current[\s\S]*personalRemovalInFlight\.current = true/,
    "a double-click cannot dispatch the destructive removal RPC twice before React rerenders");
  assert.match(providerSettings, /removePersonalHistory[\s\S]*removePersonalIrreversible/,
    "the confirmation explains both history retention and irreversible credential removal");
  assert.match(providerSettings, /kind: "empty-personal"[\s\S]*personalEmptyHint/,
    "a Personal Space with zero saved connections has a real empty state and add affordance");
  assert.match(providerSettings, /uniquePersonalConnectionId[\s\S]*state\.connections[\s\S]*organizations\?\.connections/,
    "each account gets a collision-free local connection identity");
  assert.match(providerSettings, /if \(input\.activate && organizations\)[\s\S]*activeId: input\.id/,
    "activating a named personal account keeps the shared route state on that exact connection id");
  assert.match(providerSettings, /"token-plan": \{ en: "Alibaba Cloud Model Studio Token Plan", zh: "阿里云百炼 Token Plan" \}/,
    "built-in provider names are localized without changing stable provider IDs");
  assert.match(providerSettings, /<option value=\{provider\.id\} key=\{provider\.id\}>\{providerDisplayName\(provider, locale\)\}<\/option>/,
    "the provider selector displays the active locale instead of engine-internal English labels");
  assert.match(providerSettings, /"volcengine-agent-plan": \{ en: "Volcengine Ark Agent Plan", zh: "火山方舟 Agent Plan" \}/);
  assert.match(providerSettings, /"volcengine-coding-plan": \{ en: "Volcengine Ark Coding Plan", zh: "火山方舟 Coding Plan" \}/);
  assert.match(providerSettings, /defaultEffort: "Default reasoning effort"[\s\S]*defaultEffort: "默认思考强度"/,
    "the connection editor names reasoning as a default instead of changing active work");
  assert.match(providerSettings, /effortMinimal: "最少"[\s\S]*effortXHigh: "超高"/,
    "provider-native intermediate reasoning levels remain localized");
  assert.match(providerSettings, /modelEntries\.find\(\(entry\) => entry\.id === personalDraft\.model\.trim\(\)\)\?\.effortLevels/,
    "the Personal connection editor reads effort levels from the selected model's capability record");
  assert.match(providerSettings, /personalDraft\.reasoningEffort[\s\S]*clearReasoningEffort: true/,
    "automatic reasoning explicitly clears an old pinned default while a selected level is persisted");
  assert.match(app, /minimal: \["最少思考", "Minimal reasoning"\][\s\S]*low: \["低思考", "Low reasoning"\]/,
    "chat no longer mislabels low reasoning as a provider speed tier");
  assert.match(providerSettings, /runRouteMutation\?: <T>/,
    "route-changing provider actions are owned by the App-level Space transaction");
  for (const routeMutation of [
    "saveProviderSettings",
    "createProviderConnection",
    "useProviderConnection",
    "removeProviderConnection",
    "unpinProjectProfile",
    "useOrganizationConnection",
    "removeOrganizationConnection",
    "enrollOrganizationConnection",
  ]) {
    assert.match(
      providerSettings,
      new RegExp(`mutateRoute\\(\\(\\) => client\\.${routeMutation}`),
      `${routeMutation} must run under the App-owned Space transaction`,
    );
  }
  assert.match(providerSettings, /selectedConnection\.keyHint/, "saved connections expose only the engine's redacted key hint");
  assert.match(providerSettings, /client\.testProviderConnection/, "each named connection can be checked independently");
  assert.match(providerSettings, /client\.useProviderConnection/, "the canonical Personal route can become the new-session default");
  assert.match(client, /settings\.profiles\.unpin/);
  assert.match(providerSettings, /state\.current\.profileSource === "pin"/);
  assert.match(providerSettings, /client\.unpinProjectProfile\(cwd\)/, "project route recovery is an explicit authenticated Serve action");
  assert.match(providerSettings, /Existing sessions keep the identity they started with|已有会话仍保留创建时的身份/);
  assert.match(client, /knownModels\?: readonly string\[\]/);
  assert.match(client, /legacy\?: boolean/);
  assert.match(providerSettings, /provider\.location !== "managed"[\s\S]{0,100}!isLegacyProvider\(provider\)/);
  assert.match(providerSettings, /new Set\(\["qwen", "qwen-oauth"\]\)/, "old engines cannot re-advertise either legacy Qwen setup entry");
  assert.match(providerSettings, /providerOptionGroups[\s\S]*newPersonalProviders\.filter/, "legacy Qwen routes stay readable but cannot be newly created");
  assert.match(providerSettings, /SUBSCRIPTION_PLAN_PROVIDER_IDS = new Set\(\[[\s\S]*"token-plan",[\s\S]*"minimax-token-plan",[\s\S]*"volcengine-agent-plan"/,
    "subscription plans share strict key-scoped model-catalog behavior");
  assert.match(providerSettings, /SUBSCRIPTION_PLAN_PROVIDER_IDS = new Set\(\[[\s\S]*"volcengine-coding-plan"/,
    "Coding Plan also keeps its key-scoped model catalog authoritative");
  assert.match(providerSettings, /<ModelCombobox[\s\S]*options=\{selectedModelOptions\}/, "known and live models use one searchable selector");
  assert.match(providerSettings, /customModelNeedsTest[\s\S]*customModelVerified/, "catalog-external IDs expose their verification state");
  assert.match(providerSettings, /const testValid[\s\S]*const valid = testValid && selectedModelAllowed/, "a custom model can be tested before it is allowed to save");
  assert.match(providerSettings, /personalConnectionValid = personalConnectionTestValid[\s\S]*&& personalRouteTested[\s\S]*&& personalModelAllowed/);
  assert.match(providerSettings, /personalRouteTested = personalModelVerified/,
    "a successful probe is bound to the exact provider, endpoint, and model candidate");
  assert.match(providerSettings, /filter\(\(candidate\) => candidate !== personalCandidateKey\)/,
    "retesting the same candidate invalidates its prior receipt until the new probe succeeds");
  assert.match(providerSettings, /savedVerificationFailed:[^\n]*still saved|savedVerificationFailed:[^\n]*仍已保存/);
  assert.match(providerSettings, /testSavedPersonalConnection[\s\S]*if \(result\.ok\)[\s\S]*setModels\(\[\]\)/);
  assert.match(providerSettings, /!SUBSCRIPTION_PLAN_PROVIDER_IDS\.has\(selected\?\.id \?\? ""\) \|\| models\.length === 0/,
    "a live subscription catalog remains authoritative even after a custom probe");
  assert.match(providerSettings, /Token Plan[\s\S]*no Token Plan browser login|Token Plan[\s\S]*不提供 Token Plan 浏览器登录/);
  assert.match(providerSettings, /MiniMax Token Plan[\s\S]*MiniMax-M3[\s\S]*(?:text and image|文字与图片)/,
    "MiniMax Token Plan explains its official Codex route and native multimodality");
  assert.match(preview, /id: "minimax-token-plan"[\s\S]*defaultModel: "MiniMax-M3"[\s\S]*https:\/\/api\.minimaxi\.com\/v1/);
  assert.match(preview, /id: "volcengine-agent-plan"[\s\S]*defaultModel: "auto"[\s\S]*https:\/\/ark\.cn-beijing\.volces\.com\/api\/plan\/v3/);
  assert.match(preview, /id: "volcengine-coding-plan"[\s\S]*defaultModel: "ark-code-latest"[\s\S]*https:\/\/ark\.cn-beijing\.volces\.com\/api\/coding\/v3/);
  assert.match(providerSettings, /火山方舟 Agent Plan[\s\S]*(?:Codex Responses|ARK_API_KEY)/,
    "Volcengine Agent Plan explains its dedicated Codex route and key type");
  assert.match(providerSettings, /火山方舟 Coding Plan[\s\S]*(?:ark-code-latest|ARK_API_KEY)/,
    "Volcengine Coding Plan explains its separate route and console-selected alias");
  assert.match(
    providerSettings,
    /selected\.customBaseURL \|\| !!selected\.defaultBaseURL[\s\S]*readOnly=\{!selected\.customBaseURL\}/,
    "fixed provider endpoints remain visible, selectable and copyable",
  );
  assert.match(
    providerSettings,
    /personalProvider\.customBaseURL \|\| !!personalProvider\.defaultBaseURL[\s\S]*readOnly=\{!personalProvider\.customBaseURL\}/,
    "named Token Plan connections show the same fixed endpoint",
  );
  const addFlow = providerSettings.slice(providerSettings.indexOf('className="provider-enrollment-form provider-personal-form"'));
  const planPosition = addFlow.indexOf("copy.providerPlan");
  const endpointPosition = addFlow.indexOf("copy.endpoint");
  const keyPosition = addFlow.indexOf("copy.key");
  const verifyPosition = addFlow.indexOf("copy.verifyAndLoad");
  const modelPosition = addFlow.indexOf("<ModelCombobox");
  assert.ok(
    planPosition >= 0 && endpointPosition > planPosition && keyPosition > endpointPosition
      && verifyPosition > keyPosition && modelPosition > verifyPosition,
    "new connections follow plan/provider → visible endpoint → key verification → model selection",
  );
  assert.doesNotMatch(providerSettings, /<p className="provider-catalog-caption">/,
    "the connection rail lists saved connections and companies, not every provider preset");
  assert.match(lightTheme, /data-theme="light"\] \.provider-presets \{[\s\S]*background: #f7f2ea/,
    "light mode replaces the dark provider gradient instead of only setting background-color");
  assert.match(lightTheme, /data-theme="light"\] \.model-combobox-list button \{[\s\S]*color: #3f3933/,
    "light model choices have an explicit readable foreground");
  assert.match(lightTheme, /data-theme="light"\] \.model-menu-list > button\.selected strong[\s\S]*color: #87382c/,
    "the selected chat model remains legible in light mode");
  for (const selector of [
    "organization-facts > div",
    "personal-connection-endpoint",
    "provider-model-readonly",
  ]) {
    const block = css.match(new RegExp(`\\.${selector.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
    assert.match(block, /background:\s*var\(--surface-raised\)/, `${selector} follows the active theme surface`);
    assert.match(block, /border:\s*1px solid var\(--border\)/, `${selector} follows the active theme border`);
  }
  assert.match(css, /\.organization-facts span \{[\s\S]*color:\s*var\(--ink-muted\)/);
  assert.match(css, /\.organization-facts strong \{[\s\S]*color:\s*var\(--ink-strong\)/);
  assert.match(css, /\.personal-connection-endpoint span \{[\s\S]*color:\s*var\(--ink-muted\)/);
  assert.match(css, /\.personal-connection-endpoint strong \{[\s\S]*color:\s*var\(--ink-strong\)/);
  assert.match(css, /\.provider-model-readonly \{[\s\S]*color:\s*var\(--ink-strong\)/);
  assert.match(app, /engineNeedsRestart=\{engineVersionNeedsAttention\}/, "the provider page should receive the running-engine upgrade state");
  assert.match(app, /cwd=\{activeSession\?\.cwd \?\? server\?\.cwd\}/, "Settings resolves the same workspace cwd used by new sessions");
  assert.match(app, /scope=\{activeSession \? "workspace" : "global"\}/);
});

test("Space changes and reconnects clear tenant-bound surfaces before authoritative reload", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const clearStart = app.indexOf("const clearEngineBoundSurfaces");
  const connectStart = app.indexOf("const connect = useCallback");
  const switchStart = app.indexOf("const switchSpace = async");
  const providerMutationStart = app.indexOf("const runProviderRouteMutation");
  assert.ok(clearStart >= 0 && connectStart > clearStart && switchStart > connectStart && providerMutationStart > switchStart);

  const clearSource = app.slice(clearStart, connectStart);
  for (const sensitiveReset of [
    "activeRef.current = null",
    "attachedSessionsRef.current.clear()",
    "sessionsRef.current = []",
    "transcriptsRef.current = {}",
    "setTranscripts({})",
    "setAgentCatalog(null)",
    "setAuto(null)",
    "setArtifacts(null)",
  ]) assert.ok(clearSource.includes(sensitiveReset), `missing reconnect reset: ${sensitiveReset}`);

  assert.match(
    app,
    /if \(transcriptsRef\.current\[id\] && attachedSessionsRef\.current\.has\(id\)\)[\s\S]*activateSession\(id, expected\)[\s\S]*return;/,
    "a transcript repopulated by late stream events is reused only while its Space attachment is still authoritative",
  );

  const connectSource = app.slice(connectStart, switchStart);
  assert.match(connectSource, /clearEngineBoundSurfaces\(\{ preserveQueuedInputs: true \}\);[\s\S]*previous\?\.close\(\)/);
  assert.match(connectSource, /c\.onClose = \(\) => \{[\s\S]*clearEngineBoundSurfaces\(\)/);
  assert.match(app, /const sessionCommandOutcomeUnknown[\s\S]*idempotency receipt could not be saved/,
    "an acknowledged transport is still outcome-unknown when the durable terminal receipt failed");
  assert.match(app, /if \(!client\.supportsFeature\(SESSION_DURABLE_COMMAND_FEATURE\)\) return false;/,
    "an old v1-only engine never advertises a reconnect retry as crash-safe");
  assert.match(app, /if \(sessionCommandOutcomeUnknown\(c, e\)\)[\s\S]*attachedSessionsRef\.current\.delete\(sessionId\)[\s\S]*commandId/,
    "a visible retry must resume/reconcile before reusing the exact internal command UUID");
  assert.match(app, /if \(session && sessionSpaceId\(session, spaceDirectory\) === spaceDirectory\.activeId\) return;[\s\S]*activeRef\.current = null;[\s\S]*setActive\(null\)/);

  const providerMutationSource = app.slice(providerMutationStart, app.indexOf("/** Open an automated run", providerMutationStart));
  assert.match(providerMutationSource, /clearEngineBoundSurfaces\(\);[\s\S]*value = await mutation\(\)/,
    "provider activation clears the old tenant surface before the engine route changes");
  assert.match(providerMutationSource, /client\.listSpaces\(cwd\)[\s\S]*switchSpaceRef\.current\(directory\.activeId, \{[\s\S]*activeDirectory: directory/,
    "provider activation commits only an authoritative Space snapshot");
  assert.match(app, /spaceDirectoryRef\.current\?\.activeId !== "personal"[\s\S]*setAuto\(null\)/);
  assert.match(app, /spaceDirectoryRef\.current\?\.activeId !== "personal"[\s\S]*setArtifacts\(null\)/);
  assert.match(app, /activeSpaceId !== "personal"[\s\S]*localResourceIsolationNotice/,
    "machine-global automations and deliverables stay hidden in company Spaces");
});

test("company conversations cannot read or open machine-global Artifact surfaces", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");

  assert.match(
    app,
    /const personalLocalSurfaceSession[\s\S]*directory\.activeId !== "personal"[\s\S]*sessionSpaceId\(session, directory\) === "personal"/,
    "local Artifact access requires both an active Personal Space and a Personal-owned session",
  );
  assert.match(
    app,
    /if \(personalLocalSurfaceSession\(sessionId\)\) \{[\s\S]*presentationSurfaceTurnsRef\.current\[sessionId\]/,
    "a company send never registers local Presentation recovery",
  );
  assert.match(
    app,
    /const artifactScope = e\.resource\?\.type === "artifact"[\s\S]*capturePersonalLocalSurfaceScope\(e\.sessionId\)[\s\S]*if \(e\.resource\?\.type === "artifact" && !artifactScope\)/,
    "company Artifact surface events fail closed before any global Artifact RPC",
  );
  assert.ok(
    app.match(/personalLocalSurfaceScopeIsCurrent\(artifactScope\)/g)?.length >= 3,
    "late Artifact success, error, and cleanup paths all recheck their Personal session scope",
  );
  assert.match(
    app,
    /const recoverPresentationSurface[\s\S]*capturePersonalLocalSurfaceScope\(sessionId\)[\s\S]*listArtifacts\(\)[\s\S]*personalLocalSurfaceScopeIsCurrent\(recoveryScope\)/,
    "compatibility recovery is tenant-checked before and after its asynchronous global read",
  );
  assert.match(
    app,
    /const next = await client\.listArtifacts\(\);\s+if \(clientRef\.current !== client \|\| spaceDirectoryRef\.current\?\.activeId !== "personal"\) return;/,
    "a late Office refresh cannot repopulate company UI after a Space switch",
  );
});

test("bot settings show redacted live gateway health without model polling", () => {
  const gatewaySettings = readFileSync(`${root}/src/GatewaySettings.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8"));

  assert.match(client, /settings\.gateways\.list/);
  for (const method of ["start", "status", "cancel"]) {
    assert.match(client, new RegExp(`settings\\.gateways\\.login\\.${method}`));
  }
  assert.match(gatewaySettings, /const REFRESH_MS = 120_000/);
  assert.match(gatewaySettings, /client\.listGatewayStatuses\(\)/);
  assert.match(gatewaySettings, /lastConnectedAt, status\.lastPollAt, status\.lastMessageAt/);
  assert.match(gatewaySettings, /lastErrorCode === "session-expired"/);
  assert.match(gatewaySettings, /status\.runtimeState !== "connected"/);
  assert.match(gatewaySettings, /processOnly/);
  assert.match(gatewaySettings, /不调用模型，也不消耗 Token/);
  assert.match(gatewaySettings, /“传输在线”不等于端到端回复已验证/);
  assert.match(gatewaySettings, /核对飞书机器人私聊回复中的配对码/);
  assert.match(gatewaySettings, /普通群聊 @ 不会启动 Hara，除非已显式启用 Flow 或 Bridge/);
  assert.match(gatewaySettings, /status\.directMessageAccess === "blocked"/);
  assert.match(gatewaySettings, /status\.directMessageAccess === "ready"/);
  assert.match(gatewaySettings, /settings\.gateways\.start/);
  assert.match(gatewaySettings, /settings\.gateways\.stop/);
  assert.match(gatewaySettings, /settings\.gateways\.authorization\.approve/);
  assert.match(gatewaySettings, /status\.managedByServe/);
  assert.match(gatewaySettings, /status\.pendingAuthorization/);
  assert.match(gatewaySettings, /授权此用户/);
  assert.match(gatewaySettings, /无需打开终端/);
  assert.doesNotMatch(gatewaySettings, /connected: "(?:Connected|已连接)"/);
  assert.match(gatewaySettings, /import\("qrcode"\)/, "the QR encoder is loaded only after login starts");
  assert.match(gatewaySettings, /window\.setTimeout\(\(\) => void poll\(\), LOGIN_POLL_MS\)/, "polling is recursive and non-overlapping");
  assert.match(gatewaySettings, /window\.clearTimeout\(timer\)/, "polling is cancelled when the panel unmounts");
  assert.match(gatewaySettings, /client\.cancelGatewayLogin\("weixin", active\.id\)/, "unmount closes the owned login session");
  assert.match(gatewaySettings, /Generated locally · not uploaded|仅在本机生成 · 不上传/);
  assert.doesNotMatch(gatewaySettings, /api\.qrserver|chart\.google|quickchart|fetch\(/i, "QR payloads are never uploaded to a renderer service");
  assert.match(css, /\.gateway-login-panel/);
  assert.equal(pkg.dependencies.qrcode.length > 0, true);
  const gatewayStatusShape = client.match(/export type GatewayStatus = \{([\s\S]*?)\n\};/)?.[1] ?? "";
  assert.match(client, /directMessageAccess\?: "ready" \| "blocked" \| "unknown"/);
  assert.match(client, /managedByServe\?: boolean/);
  assert.match(client, /pendingAuthorization\?:/);
  assert.match(client, /startGateway\(platform: "weixin" \| "feishu"\)/);
  assert.match(client, /stopGateway\(platform: "weixin" \| "feishu"\)/);
  assert.match(client, /approveGatewayAuthorization\(requestId: string\)/);
  assert.doesNotMatch(
    gatewayStatusShape,
    /\b(?:apiKey|appId|appSecret|token)\??\s*:/i,
    "renderer status never accepts connector credentials",
  );
});

test("the model switchboard uses user-added enterprise connections instead of a static managed preset", () => {
  const providers = readFileSync(`${root}/src/ProviderSettings.tsx`, "utf8");
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");

  for (const method of ["list", "enroll", "use", "remove", "check"]) {
    assert.match(client, new RegExp(`settings\\.organizations\\.${method}`));
  }
  assert.match(providers, /Promise\.allSettled\(\[[\s\S]*listProviderSettings[\s\S]*listOrganizationConnections/);
  assert.match(providers, /provider\.location !== "managed"/, "the provider catalog's generic gateway is not rendered as a fixed choice");
  assert.match(providers, /organizations\?\.connections\.map/, "every user-added Hara Control is rendered in the switchboard");
  assert.match(providers, /uniqueOrganizationId/, "multiple deployments receive collision-safe local identities");
  assert.match(providers, /type="password"/);
  assert.doesNotMatch(providers, /localStorage\.(setItem|getItem)/);
  assert.match(
    providers,
    /const transientCode = registrationCode\.trim\(\);[\s\S]*setRegistrationCode\(""\);[\s\S]*await mutateRoute\(\(\) => client\.enrollOrganizationConnection/,
    "the one-time registration code leaves renderer state before the network request",
  );
  assert.match(providers, /No enterprise is preconfigured|没有预置任何企业/);
  assert.match(
    providers,
    /onSubmit=\{\(event\) => \{ event\.preventDefault\(\); void enrollOrganization\(false\); \}\}/,
    "saving an enterprise connection is the default form action and does not replace Personal",
  );
  assert.match(providers, /onClick=\{\(\) => void enrollOrganization\(true\)\}/, "switching to an enterprise is explicit");
  assert.match(providers, /editingOrganization \? existing\?\.active === true : activateRequested/, "re-enrollment preserves an inactive enterprise instead of stealing the current route");
  assert.match(providers, /仅保存，不切换当前连接|Save without switching/, "the safe action explains that the current route stays active");
  assert.match(providers, /window\.confirm\(copy\.removeConfirm\)/, "local removal explains that server-side revocation is separate");
  assert.match(providers, /client\.checkOrganizationConnection/, "connection health is checked explicitly rather than by model polling");
  assert.match(client, /interface OrganizationServiceSummary[\s\S]*status: "ACTIVE"/);
  assert.match(providers, /selectedOrganization\.services\.map/, "active organization services are visible on the selected connection");
  assert.match(providers, /organizationServiceDESK_TASKS/);
  assert.match(providers, /service\.host/, "the renderer shows only a redacted service host");
  assert.match(readFileSync(`${root}\/src\/App.css`, "utf8"), /\.organization-service-catalog/);
  assert.doesNotMatch(providers, /deviceToken|authorization/i, "renderer never accepts the organization device credential");
  assert.match(
    app,
    /onSaved=\{\(next: ProviderSettingsState\) => \{[\s\S]*void refreshGroupsDirectory\(\)/,
    "a one-click organization switch refreshes the model route and Desk bundle together",
  );
  assert.match(providers, /if \(activate\) onOrganizationActivated\?\.\(id\)/);
  assert.match(
    app,
    /onOrganizationActivated=\{\(profileId\) => \{[\s\S]*setZone\("groups"\)[\s\S]*refreshGroupsDirectory\(\)[\s\S]*selectProfile/,
    "joining and activating an organization opens its native task workspace immediately",
  );
  assert.doesNotMatch(app, /OrganizationSettings/, "the old detached enterprise card is not left below the model picker");
});

test("the provider visual QA preview can open both subscription-plan creation flows", () => {
  const preview = readFileSync(`${root}/src/ProviderSettingsPreview.tsx`, "utf8");

  assert.match(preview, /scenario === "token-plan" \|\| scenario === "coding-plan"[\s\S]*data-preview-action='add-personal'/);
  assert.match(preview, /scenario === "coding-plan" \? "volcengine-coding-plan" : "token-plan"/);
  assert.doesNotMatch(preview, /data-provider-id='token-plan'/, "preview automation cannot target a provider tile that no longer exists");
});

test("a resumed conversation exposes its persisted profile inside the searchable model picker", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");

  assert.match(client, /interface SessionInfo[\s\S]*profileId\?: string/);
  assert.match(client, /resumeSession[\s\S]*profileId\?: string/);
  assert.match(client, /listModels[\s\S]*profileId\?: string/);
  assert.match(app, /activeModelInfo\?\.profileId/);
  assert.match(app, /currentRouteBadgeLabel/);
  assert.match(app, /className="model-route pinned"/);
  assert.match(app, /管理模型与连接/);
  assert.match(css, /\.model-route/);
});

test("the chat model picker explicitly copies context into a profile-pinned organization conversation", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const providers = readFileSync(`${root}/src/ProviderSettings.tsx`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");

  assert.match(client, /interface OrganizationConnection[\s\S]*availableModels\?: string\[\]/);
  assert.match(client, /OrganizationAccessState[\s\S]*"permanent"/);
  assert.match(app, /refreshOrganizationRoutes/);
  assert.match(app, /connection\.availableModels\?\.length/);
  assert.match(app, /startOrganizationSession\(connection, model\)/);
  assert.match(
    app,
    /await client\.forkSession\(sourceSessionId,[\s\S]*targetProfileId: connection\.id,[\s\S]*targetModel: model,[\s\S]*transferHistory: true[\s\S]*await client\.useOrganizationConnection\(connection\.id, sourceSession\.cwd\)/,
    "cross-profile selection validates and copies durable context before changing the future default",
  );
  assert.match(app, /window\.confirm\(locale === "zh"/);
  assert.match(app, /当前对话内容、任务状态和附件引用会复制到新对话/);
  assert.match(app, /下一次发送时才会作为上下文交给该企业连接/);
  assert.match(app, /原对话仍留在原连接且不会被修改/);
  assert.match(app, /delete next\[sourceSessionId\]/, "an unsent draft is moved, not duplicated across trust boundaries");
  assert.match(app, /新会话默认使用/);
  assert.match(providers, /selectedOrganization\.tokenNeverExpires \? copy\.permanent/);
  assert.match(providers, /selectedOrganization\.availableModels\.map/);
  assert.match(css, /\.model-route-group/);
  assert.match(css, /\.model-menu-route-notice/);
});

test("the chat model picker explicitly copies context back to a named personal connection", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");

  assert.match(client, /interface ProviderConnection[\s\S]*legacyPersonal: boolean/);
  assert.match(app, /visiblePersonalConnectionRoutes/);
  assert.match(app, /startPersonalConnectionSession\(connection\)/);
  assert.match(
    app,
    /await client\.forkSession\(sourceSessionId,[\s\S]*targetProfileId: connection\.id,[\s\S]*targetModel: connection\.model,[\s\S]*transferHistory: true[\s\S]*await client\.useProviderConnection\(connection\.id, sourceSession\.cwd\)/,
    "personal selection validates and copies durable context before changing the future default",
  );
  assert.match(app, /当前对话内容、任务状态和附件引用会复制到新的个人对话/);
  assert.match(app, /下一次发送时才会作为上下文交给这条个人连接/);
  assert.match(app, /className="model-route-group personal"/);
  assert.match(app, /个人直连/);
  assert.match(app, /setProviderRoutes\(next\)/, "settings changes refresh the in-composer route catalog immediately");
  assert.match(css, /\.model-route-group\.personal/);
});

test("the model picker keeps Space authority while policy-gating personal billing inside a company", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");

  assert.match(
    app,
    /const sourceSpaceId = sessionSpaceId\(sourceSession, spaceDirectoryRef\.current\);[\s\S]*const targetSpaceId = organizationConnectionSpaceId\(connection\);[\s\S]*sourceSpaceId !== targetSpaceId/,
    "organization transfers require the source and target connection to resolve to the same company Space",
  );
  assert.match(
    app,
    /const sourceIsCompany = sourceSpaceId !== "personal";[\s\S]*sourceIsCompany && sourceSpace\?\.personalModelConnections !== "allowed"[\s\S]*尚未允许在公司空间中使用成员个人 Key/,
    "company BYOK is unavailable unless the exact active Space explicitly allows it",
  );
  assert.match(
    app,
    /sourceIsCompany && !client\.supportsFeature\(SPACE_ROUTE_FEATURE\)/,
    "older engines cannot collapse company Space ownership into a personal route",
  );
  assert.match(
    app,
    /targetSpaceId: sourceSpaceId,[\s\S]*if \(!sourceIsCompany\) \{[\s\S]*await client\.useProviderConnection\(connection\.id, sourceSession\.cwd\)/,
    "company BYOK pins the model route without changing the global personal default and forks within the same Space",
  );
  assert.match(
    app,
    /activeSpaceId === "personal" \|\| companyPersonalConnectionsAllowed[\s\S]*providerRoutes\?\.connections/,
    "personal connections are listed in a company picker only after policy consent",
  );
  assert.match(
    app,
    /companyPersonalConnectionsBlocked[\s\S]*管理员未允许使用成员个人 Key；这里只显示公司托管模型/,
    "the fail-closed company state explains why personal routes are absent",
  );
  assert.match(
    app,
    /公司数据 · 个人计费/,
    "mixed company-data and personal-billing routes stay explicit in the picker",
  );
  assert.match(
    app,
    /visibleOrganizationModelRoutes[\s\S]*organizationConnectionSpaceId\(connection\) === activeSpaceId/,
    "only connections belonging to the active company Space are offered",
  );
  assert.match(
    app,
    /sessionSpaceId\(session, spaceDirectory\) === spaceDirectory\.activeId[\s\S]*setActive\(null\)/,
    "a Space transition clears any still-open transcript owned by another Space",
  );
  assert.match(
    app,
    /const wrongSpace = \(binding:[\s\S]*sessionSpaceId\(binding, directory\) !== activeSpaceId[\s\S]*sessionSpaceErrorKey\(binding, directory\)[\s\S]*if \(session && wrongSpace\(session\)\)/,
    "direct notification/session opens fail closed until their owning Space is active",
  );
  assert.match(app, /preflightReplay = await c\.readSession\(id\)[\s\S]*wrongSpace\(preflightReplay\)/);
  assert.doesNotMatch(app, /petChatApprovalRef|petChatSubmitRef/, "cross-Space routing has no hidden pet-chat submission path");
});

test("an unavailable pinned conversation falls back to local read-only history and offers an explicit route transfer", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const providerSettings = readFileSync(`${root}/src/ProviderSettings.tsx`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");

  assert.match(client, /readSession\(sessionId: string\)[\s\S]*"session\.history"/);
  assert.match(client, /targetProfileId: string;[\s\S]*targetModel: string;[\s\S]*transferHistory: true/);
  assert.match(app, /await c\.resumeSession\(id, defaultApproval \|\| undefined\)[\s\S]*await c\.readSession\(id\)/);
  assert.match(app, /setSessionReadOnly\(id, \{ reason \}\)/);
  assert.match(app, /const quarantineCompanySession = useCallback/);
  assert.match(app, /companyAccessRecoveryMessage\(e, locale\)[\s\S]*quarantineCompanySession\(sessionId, recovery\)/,
    "a live server-side revocation immediately becomes a localized read-only recovery state");
  assert.match(
    app,
    /const startOrganizationSession = async[\s\S]*?catch \(error\) \{\s*const recovery = companyAccessRecoveryMessage\(error, locale\);\s*if \(recovery\) \{\s*quarantineCompanySession\(sourceSessionId, recovery, connection\.id\);[\s\S]*?setErr\(copiedSessionId/,
    "a revoked route discovered while copying history is localized and quarantined instead of exposing the engine error",
  );
  assert.match(app, /accessState: "invalid" as const[\s\S]*authenticated: false/,
    "a rejected company route is removed from subsequent model choices without waiting for restart");
  assert.match(app, /当前仅查看本地历史/);
  assert.match(app, /选择连接并携带上下文继续/);
  assert.match(app, /activeModelConnectionFailure/);
  assert.match(app, /updateModelConnectionFailureState\(current, e\.sessionId, e\.error, e\.status\)/,
    "the live terminal event retains the auth failure even after task lifecycle completion");
  assert.match(app, /设置页验证的是新会话默认连接/,
    "an auth-failed pinned conversation explains why a successful settings probe does not migrate it");
  assert.match(app, /选择连接并继续[\s\S]*更新当前连接/,
    "an auth failure offers both context-preserving migration and credential repair");
  assert.match(providerSettings, /已有会话仍保留创建时的连接，不会自动切换/,
    "a saved-connection probe does not imply that existing conversations were migrated");
  assert.match(app, /readOnlySessionsRef\.current\[sessionId\]/, "all send entry points fail closed for a replay-only session");
  assert.match(
    app,
    /disabled=\{!!activeReadOnlySession \|\| activeAgentDismissed\}/,
    "the read-only composer cannot accept new text",
  );
  assert.match(app, /const visibleModelEntries = activeReadOnlySession[\s\S]*\? \[\]/, "the revoked pinned model is not offered as an in-place switch");
  assert.match(
    app,
    /visibleOrganizationModelRoutes[\s\S]*activeReadOnlySession \|\| connection\.id !== currentSessionProfileId/,
    "recovery can choose a newly authorized model on the same organization connection",
  );
  assert.match(css, /\.composer-readonly-warning/);
});

test("provider history resumes in place and an older engine never receives the Hara Live source id", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const center = readFileSync(`${root}/src/ExternalSessionCenter.tsx`, "utf8");
  const copy = readFileSync(`${root}/src/i18n.ts`, "utf8");

  assert.doesNotMatch(
    center,
    /set(?:RuntimeModels|RuntimeEfforts|RuntimeModes|TerminalDrafts)\(\(current\) => \([^)]*event\.currentTarget\.value/,
    "React events are read synchronously before deferred functional state updates on Windows",
  );
  assert.match(center, /const value = event\.currentTarget\.value;[\s\S]{0,120}setRuntimeModels/);
  assert.doesNotMatch(center, /setTerminalDrafts/,
    "the live terminal no longer routes keyboard input through a deferred React form event");

  assert.match(client, /resumeExternalSession\(sessionId: string\)[\s\S]*"external\.sessions\.resume"/);
  assert.match(
    app,
    /externalSessionSourceId === "runtime" && !client\.supports\("external\.sessions\.create"\)[\s\S]*setExternalSessionSourceId\("codex"\)[\s\S]*return;/,
    "staggered Desktop/engine upgrades fail over before sending an unsupported runtime source id",
  );
  assert.match(
    app,
    /const result = await client\.resumeExternalSession\(session\.id\)[\s\S]*candidate\.id === result\.session\.id \? result\.session : candidate/,
    "resume updates the selected session in place instead of inserting a second session",
  );
  assert.doesNotMatch(
    app,
    /resumeSelectedExternalSession[\s\S]{0,1800}forkExternalSession/,
    "the primary continuation path must never create a provider fork",
  );
  assert.match(center, /onResume\(\)[\s\S]*copy\.resuming[\s\S]*copy\.resume/);
  assert.match(copy, /externalSessionsResume:\s*"原地恢复并继续"/);
  assert.match(copy, /Hara 不会复制它，也不会更换 Session ID/);
  assert.match(copy, /externalStateWaiting: "终端待输入 · 可继续"/,
    "a persistent provider prompt is not presented as an indefinite app-level wait");
  assert.match(copy, /externalStateError: "不可用"/,
    "a failed external session is presented as unusable instead of another vague activity state");
  assert.match(copy, /externalSessionsModeHistory: "需手动接入"/,
    "protected history describes the required action instead of looking like a pending spinner");
});

test("the composer has per-session attachments, bounded folders, and capability-aware model selection", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const composer = readFileSync(`${root}/src/composer-state.ts`, "utf8");
  const providerSettings = readFileSync(`${root}/src/ProviderSettings.tsx`, "utf8");
  const timeline = readFileSync(`${root}/src/ConversationTimeline.tsx`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");

  assert.match(app, /useState<Record<string, ComposerDraft>>/);
  assert.match(app, /composerDrafts\[active\]/, "text and attachments are resolved by the active session");
  assert.doesNotMatch(app, /pendImgs|setPendImgs/, "attachments cannot leak through one global image list");
  assert.match(app, /attachPickedFiles\("image"\)/);
  assert.match(app, /attachPickedFiles\("file"\)/);
  assert.match(app, /attachPickedDirectory\(\)/);
  assert.match(app, /getCurrentWebview\(\)[\s\S]*onDragDropEvent/,
    "the formal conversation composer listens to Tauri's cross-application file drop channel");
  assert.match(app, /activeRef\.current !== targetSessionId[\s\S]*readOnlySessionsRef\.current\[targetSessionId\]/,
    "a delayed native drop cannot cross sessions or enter replay-only history");
  assert.match(app, /addComposerAttachments\(targetSessionId, additions\)/);
  assert.match(app, /composer-shell \$\{composerDragActive \? "drop-active" : ""\}/);
  assert.match(app, /松开后加入本轮上下文/);
  assert.match(app, /只建立有界清单，不整目录注入模型/);
  assert.match(app, /切换 Agent 工作区/, "persistent workspace and one-turn folder context are distinguished");
  assert.match(app, /canSend=\{activeDraftCanSend\}/, "an attachment-only compatible turn can be sent");
  const inputRow = readFileSync(`${root}/src/ComposerInputRow.tsx`, "utf8");
  assert.match(inputRow, /const sendEnabled = canSend && !busy/);
  assert.match(inputRow, /disabled=\{!sendEnabled\}/);
  assert.match(app, /activeAttachmentIssue/, "incompatible image routes block send without deleting the draft");
  assert.match(app, /自动调度也不保证图片会交给多模态模型/,
    "an unverified auto route explains that text routing is not an image-capability guarantee");
  assert.match(app, /setVisionSettingsFocusRequest[\s\S]*setSetSec\("providers"\)[\s\S]*setZone\("settings"\)[\s\S]*配置识图前置/,
    "the blocked composer links directly to the current connection's vision-first settings");
  assert.match(providerSettings, /focusVisionRequest[\s\S]*visionSectionRef[\s\S]*scrollIntoView/,
    "the settings destination reveals and focuses the connection-bound vision section");
  assert.match(app, /mode === "vision-sidecar"/, "Desktop explains the configured image pre-processing route");
  assert.doesNotMatch(composer, /mode === "unsupported" \|\| capabilities\.image\.mode === "vision-sidecar"/,
    "an authorized vision-first route accepts an image attachment");
  assert.match(client, /settings\.vision\.save/, "vision-first settings use an explicit engine RPC");
  assert.match(app, /modelSearch/);
  assert.match(app, /visibleModelEntries/);
  assert.match(app, /className="composer-menu model-menu"[\s\S]*?className="runtime-menu-controls"[\s\S]*?approval-select[\s\S]*?effort-select/,
    "per-conversation permission and reasoning overrides stay inside the on-demand runtime menu");
  assert.match(app, /if \(!cx \|\| cx\.pct < 70\) return null/,
    "context usage remains quiet until it becomes operationally relevant");
  assert.match(client, /features\?: string\[\]/);
  assert.match(client, /supportsFeature\(feature: string\)/);
  assert.match(client, /attachments\?: SessionAttachmentIntent\[\]/);
  assert.match(composer, /image-unsupported/);
  assert.match(composer, /engine-update-required/);
  assert.match(timeline, /message-attachments/);
  assert.match(css, /\.composer-shell/);
  assert.match(css, /\.composer-shell\.drop-active/);
  assert.match(css, /\.composer-drop-note/);
  assert.match(css, /\.composer-menu/);
});

test("engine health follows SemVer precedence instead of raw text equality", () => {
  assert.equal(classifyEngineVersion("0.124.1", "0.124.1"), "matching");
  assert.equal(classifyEngineVersion("v0.124.1+external.7", "0.124.1+desktop.2"), "matching");
  assert.equal(classifyEngineVersion("0.125.0", "0.124.9"), "newer");
  assert.equal(classifyEngineVersion("1.0.0", "0.124.9"), "newer");
  assert.equal(classifyEngineVersion("0.124.1-beta.2", "0.124.1"), "older");
  assert.equal(classifyEngineVersion("0.123.9", "0.124.1"), "older");
  assert.equal(classifyEngineVersion("dev-build", "0.124.1"), "incompatible");
  assert.equal(classifyEngineVersion("", "0.124.1"), "unknown");
});

test("an unconfigured serve routes Desktop into provider settings instead of parsing an auth failure", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  assert.match(app, /info\.setupState === "needs-credentials"/);
  assert.match(app, /setSetSec\("providers"\)/);
  assert.match(app, /setupRequired \|\| !pendingRef\.current/, "a pending empty-state action waits until provider setup succeeds");
  assert.match(app, /Update Hara Desktop/, "an old bundled engine gives the actionable product upgrade path");
  assert.doesNotMatch(app, /npm install -g @nanhara\/hara@latest/, "a global CLI upgrade cannot replace the bundled Desktop engine");
});

test("the assistant empty state is a plain-language workbench backed by real sessions", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const starter = readFileSync(`${root}/src/WorkStarter.tsx`, "utf8");
  const prompt = readFileSync(`${root}/src/work-starter-prompt.ts`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const native = readFileSync(`${root}/src-tauri/src/lib.rs`, "utf8");

  assert.match(app, /<WorkStarter/);
  assert.match(app, /sessionId = await openAssistant\(\)/);
  assert.match(app, /await sendText\(sessionId, prompt, attachments\)/, "a starter job must enter the normal serve-backed conversation with structured attachments");
  assert.match(starter, /onDragDropEvent/, "the native desktop drop channel accepts real file-system paths");
  assert.match(starter, /onPickFiles\("image"\)/);
  assert.match(starter, /onPickFiles\("file"\)/);
  assert.match(starter, /onPickDirectory/);
  assert.match(starter, /onPasteImages/);
  assert.match(starter, /attachment\.name/, "the attachment tray shows a safe basename");
  assert.doesNotMatch(starter, /attachment\.path/, "the homepage never renders a local absolute path");
  assert.match(app, /"classify_attachment_paths"/);
  assert.match(app, /entry\.byteSize/);
  assert.match(app, /f\.size > maxBytes/);
  assert.match(app, /尚未发送给模型，也不会静默转用 OCR/);
  assert.match(client, /maxBytes\?: number/);
  assert.match(native, /MAX_COMPOSER_IMAGE_BYTES: usize = 3_600_000/);
  assert.match(native, /byte_size: Option<u64>/);
  assert.match(app, /appendComposerAttachments\(attachments, draft\.attachments\)/, "a failed first turn restores the exact selected material");
  assert.doesNotMatch(starter, /\b(?:Agent|Skill|MCP|cwd)\b/, "novice-facing copy must not expose runtime jargon");
  assert.match(prompt, /语义可编辑 PPTX/);
  assert.match(prompt, /视觉保真浏览器 HTML\/PDF/, "presentation prompts must state the export-fidelity boundary");
  assert.match(prompt, /能力没有返回已验证回执前不能声称导出成功/, "artifact cards must require a verified capability receipt before promising an export");
  assert.match(prompt, /不得另行配置或调用视觉辅助模型/, "ordinary presentation work must not pull a second model into the default path");
  assert.match(starter, /aria-label=\{copy\.describe\}/);
  assert.match(starter, /buildWorkPrompt\("general"/, "the homepage sends one goal and leaves capability routing to Hara");
  assert.doesNotMatch(starter, /WorkbenchApp|onOpenApp|onOpenProject/, "the homepage must not expose an app or project picker");
  assert.match(css, /\.workstarter-examples/);
  assert.match(css, /@media \(max-width: 760px\)/, "the workbench must remain usable in a narrow window");
});

test("the deliverables workbench stays serve-backed and native presentations use one exact presenter", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const workbench = readFileSync(`${root}/src/ArtifactWorkbench.tsx`, "utf8");
  const presenter = readFileSync(`${root}/src/PresentationWorkbench.tsx`, "utf8");
  const presenterCss = readFileSync(`${root}/src/PresentationWorkbench.css`, "utf8");
  const officeEditorCss = readFileSync(`${root}/src/OfficeEditorShell.css`, "utf8");
  const embeddedBrowser = readFileSync(`${root}/src/EmbeddedBrowserSurface.tsx`, "utf8");
  const office = readFileSync(`${root}/src/OfficeHome.tsx`, "utf8");
  const extensionState = readFileSync(`${root}/src/extension-dock-state.ts`, "utf8");
  const copy = readFileSync(`${root}/src/i18n.ts`, "utf8");
  const prompt = readFileSync(`${root}/src/work-starter-prompt.ts`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  const capabilities = readFileSync(`${root}/src-tauri/capabilities/default.json`, "utf8");
  const nativeHost = readFileSync(`${root}/src-tauri/src/lib.rs`, "utf8");

  for (const method of [
    "artifact.import",
    "artifact.list",
    "artifact.get",
    "artifact.revisions",
    "artifact.validate",
    "artifact.export",
    "presentation.create",
    "presentation.import",
    "presentation.update",
    "presentation.get",
    "presentation.validate",
    "presentation.preview",
    "presentation.preview-file",
    "presentation.export",
    "presentation.render",
  ]) {
    assert.match(client, new RegExp(method.replace(".", "\\.")));
  }
  assert.match(app, /presentation: \["hpres", "json", "md", "markdown", "pptx", "ppt", "odp"\]/);
  assert.match(app, /spreadsheet: \["xlsx", "xls", "csv", "ods"\]/);
  assert.match(app, /document: \["docx", "doc", "odt", "rtf", "md", "txt"\]/);
  assert.match(app, /await client\.importArtifact\(selected, kind \? \{ kind \} : undefined\)/);
  assert.match(app, /await client\.importPresentation\(selected\)/, "controlled Hara JSON and Slidev Markdown enter the native runtime");
  assert.match(app, /client\.getArtifact\(imported\.artifact\.artifactId\)/, "a new import is integrity-checked before display");
  assert.match(app, /<ArtifactWorkbench/);
  assert.match(app, /<PresentationWorkbench/);
  assert.match(app, /zone === "office"/, "Office owns the deliverables shelf and workbench");
  assert.match(app, /<OfficeHome/);
  assert.match(office, /copy\.included/);
  assert.match(office, /copy\.localFirst/);
  assert.match(office, /onClick=\{\(\) => onImport\(item\.id\)\}/, "each Office type card starts a matching filtered import");
  assert.match(css, /\.office-kind-card[\s\S]*display:\s*flex[\s\S]*padding:\s*30px 30px 76px/, "Office cards reserve a separate footer row for formats and the import action");
  assert.doesNotMatch(app, /invoke\([^)]*"artifact\./, "the renderer never bypasses hara serve for Artifact authority");
  assert.match(workbench, /<button[\s\S]*artifact-verify-action/, "integrity verification is keyboard accessible");
  assert.match(workbench, /artifact-export-action/, "same-format export is a separate keyboard-accessible action");
  assert.match(app, /client\.validateArtifact\(artifactId, revisionId\)/, "verification creates a Serve-backed report for the exact revision");
  assert.match(app, /client\.exportArtifact\(\{/, "export authority remains in Hara Serve");
  assert.match(app, /client\.exportPresentation\(\{/, "editable PPTX and exact HTML export remain Serve-owned");
  assert.doesNotMatch(app, /openPath\(/, "presentation preview stays inside Hara instead of jumping to the system browser");
  assert.doesNotMatch(capabilities, /opener:allow-open-path/, "the embedded Browser needs no filesystem-open privilege");
  assert.match(app, /presentationBrowserTabId\(/, "Open in Browser creates an owner-bound Dock tab");
  assert.match(app, /type: "presentation-browser"/);
  assert.match(embeddedBrowser, /srcDoc=\{html\}/, "the Browser tab renders the exact Serve-produced HTML in-app");
  assert.match(embeddedBrowser, /sandbox="allow-scripts allow-modals allow-downloads"/, "the browser preview has an opaque, sandboxed origin");
  assert.doesNotMatch(embeddedBrowser, /allow-same-origin/, "the full-deck Browser tab cannot reach Desktop state");
  assert.match(presenter, /srcDoc=\{livePreview\}/, "Desktop embeds only HTML returned by the canonical saved or draft presenter");
  assert.match(presenter, /sandbox="allow-scripts allow-modals allow-same-origin"/, "the exact presenter remains sandboxed inside Desktop");
  assert.match(presenter, /<OfficeEditorShell/, "Presentation uses the reusable native Office editor shell");
  assert.match(app, /client\.updatePresentation\(\{ artifactId, baseRevisionId, project \}\)/);
  assert.match(app, /client\.renderPresentation\(project\)/);
  assert.match(presenter, /onSave\(draft\)/, "saving the native editor creates a Serve-owned revision");
  assert.match(app, /const presentationEditorTabId = activePresentation[\s\S]*contextExtensionDock\.id/);
  assert.match(app, /mode: "docked"/, "Office presentations open beside the library instead of replacing the whole workspace");
  assert.match(app, /const startPresentationWorkbench = async/);
  assert.match(app, /supportsNativePresentationWorkspace\(clientRef\.current\)/, "PPT creation cannot run against an engine without typed surfaces and exact-revision editing");
  assert.match(app, /await ensurePresentationWorkspaceRef\.current\(\)/, "the Office entry safely switches an idle old engine to the bundled engine before creating a PPT");
  assert.match(
    app,
    /text: templateInstruction[\s\S]*t\("presentationWorkbenchPrompt"\)/,
    "Office creation enters the same conversational Workbench with an editable template-aware prompt",
  );
  assert.match(app, /nativePresentationRevisionFromTurn\(/, "turn-end recovery uses native Artifact metadata instead of assistant prose or a PPTX path");
  assert.match(app, /!baselineRevisionIds\.has\(artifact\.currentRevisionId\)/, "a later ordinary turn cannot reopen a pre-existing presentation from the same session");
  assert.match(extensionState, /revision\.taskRunId === sessionId/, "surface recovery is bound to the exact originating session");
  assert.match(app, /loadPresentationSurface\([\s\S]*artifactResource\.revisionId/, "Desktop verifies a coherent preview revision before reporting the surface open");
  assert.match(app, /Desktop 已加载精确版本，演示文稿现在已在右侧打开。/, "only Desktop emits the visible-success statement after loading the exact revision");
  assert.match(copy, /不要把“界面打开”列为可自行完成的待办/, "the specialist prompt does not authorize model-written UI success");
  assert.doesNotMatch(app, /const createNativePresentation = async/, "Office no longer creates a detached blank editor");
  assert.match(office, /office-extension-toggle/, "Office can hide and restore its editor dock");
  assert.match(app, /updateExtensionTab\([\s\S]*state,[\s\S]*presentationEditorTabId,/, "dirty state follows the owner-scoped tab id");
  assert.doesNotMatch(app, /`artifact:\$\{artifactId\}`/, "no legacy global Artifact tab id can migrate or orphan editor state");
  assert.match(presenter, /onExport\("pptx"\)/, "editable PPTX is a first-class export action");
  assert.match(presenter, /CHART_TYPES/, "native chart variants are edited as structured data");
  assert.match(presenter, /TEMPLATE_PRESETS/, "layout templates are edited independently from color themes");
  assert.match(presenter, /template:\s*\{\s*\.\.\.\(draft\.template \?\? \{\}\),\s*preset: event\.target\.value/u, "template selection remains structured source data");
  assert.match(presenter, /presentation-chart-series/, "chart series have a dedicated editor instead of raw JSON only");
  assert.match(presenter, /\.slide\[data-layout-status\]/, "Desktop reads the final geometry result from the canonical presenter");
  assert.match(presenter, /slide\.dataset\.layoutStatus === "fail"/, "failed geometry is separated from pending and passing states");
  assert.match(presenter, /layoutFailed/, "a failed final layout check blocks saving");
  assert.match(presenter, /hara:presentation-layout/, "Desktop observes late font and resize layout audits");
  assert.match(presenter, /readLayoutFindings/, "Desktop consumes structured block-level geometry diagnostics");
  assert.match(presenter, /presentation-layout-panel/, "layout guidance reserves its own region instead of covering the slide");
  assert.match(presenter, /presentation-quality-panel/, "narrative-quality guidance is visible below the preview instead of hidden in a report id");
  assert.match(presenter, /PRESENTATION_NARRATIVE_DUPLICATE_MESSAGE/, "quality findings use stable typed codes with localized labels");
  assert.match(presenter, /exportBlocked/, "a revise report disables export actions in-place instead of opening a doomed save dialog");
  assert.match(app, /presentationFormat !== "json"/, "the export coordinator preserves JSON recovery while stopping delivery formats before the save dialog");
  assert.match(presenter, /onExport\("json"\)/, "JSON remains a recoverable source-copy action when narrative quality needs revision");
  assert.match(presenter, /sourceExportBlocked/, "structurally blocked content cannot use the advisory JSON recovery path");
  assert.doesNotMatch(presenter, /finding\.suggestion/, "engine-authored English suggestions never leak into a localized quality panel");
  assert.match(copy, /标题和观点在重复同一句话/, "narrative-quality feedback is localized and actionable");
  assert.match(copy, /标题只保留结论/, "quality guidance explains the repair in the active locale");
  assert.match(presenter, /locateQualityFinding/, "quality findings locate the affected slide instead of acting as a dead warning strip");
  assert.match(presenter, /presentation-slide-issue/, "problem slides are marked in the thumbnail rail");
  assert.match(presenter, /aria-label=\{copy\.previewFrameLabel\}/, "the iframe keeps an accessible name without a verbose native tooltip");
  assert.doesNotMatch(presenter, /title=\{`\$\{draft\.title\} · \$\{copy\.exactPreview\}`\}/, "the preview never paints the full deck title as a hover tooltip");
  assert.match(presenter, /const MAX_PRESENTATION_BLOCKS = 6/, "the native editor shares the renderer block limit");
  assert.doesNotMatch(presenterCss, /\.presentation-preview-error\s*\{[\s\S]*?position:\s*absolute/, "layout feedback does not overlay the preview canvas");
  assert.match(copy, /presentationLayoutIssueContentOverflow: "内容被裁切"/, "raw layout codes have localized user-facing explanations");
  assert.match(copy, /默认每页 2–3 个可见内容块/, "the Office starter teaches a low-density slide contract");
  assert.match(prompt, /标题、观点、证据和行动必须各司其职/, "the conversational PPT specialist prevents semantic repetition");
  assert.doesNotMatch(officeEditorCss, /@container extension-dock \(max-width: 960px\)[\s\S]*?position:\s*absolute/, "the inspector never covers the preview at ordinary dock widths");
  assert.match(presenterCss, /is-inspector-closed/, "the properties pane can be explicitly hidden");
  assert.match(presenterCss, /is-inspector-open \.office-editor-canvas \{ display: none; \}/, "very narrow docks switch surfaces instead of overlaying them");
  assert.match(presenter, /onExport\("pdf"\)/, "PDF is a first-class, receipt-backed export from the exact presenter");
  assert.doesNotMatch(presenter, /contentWindow\?\.print\(\)/, "Desktop no longer mistakes an OS print dialog for an exported file");
  assert.match(app, /invoke<string>\("read_presentation_image"/, "image imports cross a bounded native command");
  assert.match(nativeHost, /MAX_PRESENTATION_IMAGE_BYTES/, "native image reads are size bounded");
  assert.match(nativeHost, /presentation_image_links_fail_closed/, "image reads fail closed on symlinks");
  assert.match(office, /office-template-grid/, "new presentations offer a deliberate template choice");
  for (const template of ["pitch", "report", "technical", "visual"]) {
    assert.match(office, new RegExp(`id: "${template}"`));
  }
  assert.doesNotMatch(workbench, /`\$\{copy\.verify\} · \$\{copy\.verified\}`/, "an unchecked revision is never labeled verified");
  assert.match(workbench, /artifact-preview-disclaimer/, "the decorative placeholder is explicitly labeled as not being a real layout preview");
  assert.match(copy, /原文件没有被修改/);
  assert.match(copy, /才会显示真实版面预览/);
  assert.match(copy, /只新建同格式副本；Hara 不会覆盖任何已有文件/);
  assert.match(copy, /现已支持原格式安全另存/);
  assert.match(copy, /matching reviewed capability/, "English copy also avoids promising an unavailable editor/exporter");
  assert.match(css, /\.artifact-workbench-grid/);
  assert.match(css, /\.artifact-sidebar-card:focus-visible/);
  assert.match(css, /\.artifact-verify-action:focus-visible/);
  assert.match(css, /\.artifact-export-action:focus-visible/);
  assert.match(css, /@media \(max-width: 720px\)[\s\S]*\.artifact-workbench/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)/);
});

test("the capability directory keeps package sources and reusable skills distinct", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const directory = readFileSync(`${root}/src/CapabilityDirectory.tsx`, "utf8");
  const copy = readFileSync(`${root}/src/i18n.ts`, "utf8");
  const css = readFileSync(`${root}/src/CapabilityDirectory.css`, "utf8");

  assert.match(directory, /type DirectoryView = "skills" \| "installed"/);
  assert.match(directory, /useState<DirectoryView>\("skills"\)/);
  assert.doesNotMatch(directory, /\["(?:hara|organization|market)",/);
  assert.match(directory, /\["installed", copy\.installed\]/);
  assert.match(directory, /\["skills", copy\.mySkills\]/);
  assert.match(directory, /aria-controls=\{`capability-panel-\$\{id\}`\}/);
  assert.match(directory, /event\.key === "ArrowRight"/, "directory tabs support keyboard navigation");
  assert.doesNotMatch(directory, /onOpenCore|coreCapabilityIcon/);
  assert.doesNotMatch(app, /AGENT_OFFICE_CAPABILITY|openAgentOffice/);
  assert.ok(/<ComputerUseSettings/.test(app), "computer permissions remain available in their actual settings");
  assert.match(css, /\.capability-directory-card:focus-visible/);
  assert.doesNotMatch(directory, /organization\.model|organization\.deskConnected/);
  assert.match(directory, /plugin\.enabled && \(plugin\.panels \?\? \[\]\)\.map/);
  assert.match(directory, /skills === null[\s\S]*visibleSkills\.map/);
  assert.doesNotMatch(
    directory,
    /deviceToken|authorization|enrollKey/,
    "the renderer receives status and catalog metadata, never organization credentials",
  );
  const included = app.slice(app.indexOf("<CapabilityDirectory"), app.indexOf("</Suspense>", app.indexOf("<CapabilityDirectory")));
  assert.doesNotMatch(included, /core=|organization=|onOpenCore=/, "business navigation and organization status are not duplicated as installable capabilities");
  assert.doesNotMatch(app, /workbench-deliverables-tab/, "Deliverables are on-demand Agent output, not a Workbench contact tab");
  assert.match(app, /importArtifactFile\(kind, "workbench"\)/);
  assert.ok(/onManageOrganizations/.test(app), "organization recovery remains in its existing authorized settings flow");
  assert.match(app, /const OfficeHome = lazy/);
  assert.match(app, /const CapabilityDirectory = lazy/);
  assert.match(copy, /officeIncluded: "Included in the open core"/);
  assert.match(copy, /capabilityOpenCore: "开源核心"/);
  assert.match(copy, /capabilityMarketGateTitle: "当前版本尚未启用市场服务"/);
});

test("Computer Use is a core capability with an engine-owned safety policy", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const component = readFileSync(`${root}/src/ComputerUseSettings.tsx`, "utf8");
  const client = readFileSync(`${root}/src/client.ts`, "utf8");
  const capabilities = readFileSync(`${root}/src/preinstalled-capabilities.ts`, "utf8");
  const copy = readFileSync(`${root}/src/i18n.ts`, "utf8");

  assert.match(capabilities, /id: "core\.computer-use"/);
  assert.ok(!/id: COMPUTER_USE_CAPABILITY\.id/.test(app), "the duplicate capability-directory shortcut is retired");
  assert.match(app, /<ComputerUseSettings/);
  assert.match(app, /setSetSec\("security"\)/);
  assert.match(client, /"settings\.computer\.get"/);
  assert.match(client, /"settings\.computer\.save"/);
  assert.match(client, /"settings\.computer\.browser\.install"/);
  assert.match(component, /MODES: ComputerUseMode\[\] = \["off", "read", "click", "full"\]/);
  assert.match(component, /client\.saveComputerSettings/);
  assert.match(component, /client\.installCoreBrowser/);
  assert.match(component, /settings\.modeEditable/);
  assert.match(component, /settings\.appsEditable/);
  assert.match(copy, /computerUseSafetyHint: "本机屏幕控制保留应用白名单和逐次动作确认/);
  assert.doesNotMatch(component, /apiKey|password|cookie|token/i, "the Computer Use surface never handles credentials");
});

test("the retired local group scene is absent while official owner DMs and global guards remain", () => {
  const app = readFileSync(root + "/src/App.tsx", "utf8");
  const gateway = readFileSync(root + "/src/GatewaySettings.tsx", "utf8");
  const guard = readFileSync(root + "/src/DecisionGuardSettings.tsx", "utf8");
  const retirement = readFileSync(root + "/src/retired-wechat-scene.ts", "utf8");
  assert.doesNotMatch(app, /WeChatSceneSettings|setSec === "wechat"|\["wechat",/);
  assert.match(app, /await stopRetiredWechatScene\(c\)/);
  assert.match(retirement, /client\.supports\("settings\.wechat-group\.stop"\)/);
  assert.doesNotMatch(retirement, /startGateway|stopGateway|dismissAgent|unlink|rmSync/);
  assert.match(app, /<GatewaySettings/);
  assert.match(gateway, /weixin/);
  assert.match(gateway, /client\.startGateway/);
  assert.match(gateway, /client\.stopGateway/);
  assert.ok(/security: t\("setSecurity"\)/.test(app), "computer permissions stay reachable from Safety settings");
  assert.match(app, /<ComputerUseSettings/);
  assert.match(guard, /id="settings-jev-api-key"/);
  assert.match(guard, /client\.testDecisionSettings/);
});

test("the capability center consumes one semantic light and dark design contract", () => {
  const directory = readFileSync(`${root}/src/CapabilityDirectory.tsx`, "utf8");
  const css = readFileSync(`${root}/src/CapabilityDirectory.css`, "utf8");
  const foundation = readFileSync(`${root}/src/App.css`, "utf8");
  const daylight = readFileSync(`${root}/src/theme-light.css`, "utf8");
  const design = readFileSync(`${root}/DESIGN.md`, "utf8");

  assert.match(directory, /import "\.\/CapabilityDirectory\.css"/);
  assert.match(directory, /className="capability-directory-search"/);
  assert.match(directory, /className="settings-skill-list"/);
  assert.match(directory, /<SettingsBadge>/);
  assert.doesNotMatch(css, /#[\da-f]{3,8}\b/i, "component CSS must not hard-code a theme color");
  for (const token of [
    "--surface-panel",
    "--surface-control",
    "--surface-selected",
    "--ink-strong",
    "--ink-muted",
    "--border-subtle",
    "--border-control",
    "--accent-strong",
    "--focus-ring",
  ]) {
    assert.match(css, new RegExp(`var\\(${token}\\)`), `${token} should drive the capability center`);
    assert.match(foundation, new RegExp(`${token}:`), `${token} needs a night value`);
    assert.match(daylight, new RegExp(`${token}:`), `${token} needs a daylight value`);
  }
  // The App.css contract lives in the frozen legacy section of the thin DESIGN.md; remove both together.
  const frozen = design.indexOf("## 旧版界面（冻结）");
  assert.ok(frozen > 0, "DESIGN.md keeps the frozen legacy App.css contract section");
  for (const heading of ["Theme ownership", "Semantic token contract", "Capability Center pattern"]) {
    assert.ok(design.indexOf(heading, frozen) > frozen, `${heading} belongs to the frozen legacy section`);
  }
});

test("switching places cannot reuse a conversation from the wrong place", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");

  assert.match(app, /activeByZoneRef/);
  assert.match(app, /sessionOpenRequestRef/);
  assert.match(app, /sessionActivationAllowed/, "late async session results must pass both generation and place checks");
  assert.match(app, /sessionPlace\(candidate\) === z/);
  assert.match(
    app,
    /const allowed = candidate[\s\S]*sessionPlace\(candidate\) === z[\s\S]*sessionSpaceId\(candidate, spaceDirectoryRef\.current\) === activeSpaceId[\s\S]*setActive\(allowed \? candidate\.id : null\)/,
    "each conversation place restores only a session that belongs to that place",
  );
  assert.match(app, /sessionsRef\.current = list\.sessions;\s+setSessions\(list\.sessions\)/, "fork routing sees a refreshed session before changing place");
  assert.match(app, /clearActiveSession\(id\)/, "archiving or deleting must also clear the remembered place");
});

test("disabled plugins cannot launch a panel from settings", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const directory = readFileSync(`${root}/src/CapabilityDirectory.tsx`, "utf8");

  assert.match(directory, /plugin\.enabled && \(plugin\.panels \?\? \[\]\)\.map/);
  assert.match(app, /pluginsRef\.current\?\.find\(\(plugin\) => plugin\.name === pluginName\)\?\.enabled !== true/);
  assert.match(app, /state\.tabs\s*\.filter\(\(tab\) => tab\.type === "legacy-panel" && tab\.plugin === name\)/);
  assert.match(app, /panels\.filter\(\(panel\) => panel\.plugin !== name\)/, "disabling a plugin evicts cached project panels");
  assert.match(app, /const plugin = pluginsRef\.current\?\.find/, "cached project panels are gated again before launch");
  assert.match(app, /className="ready-error" role="alert"/, "ready-state failures stay visible and dismissible");
});

test("plugin dock shortcuts stay default-hidden and reuse the project-authorized panel path", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const navigation = readFileSync(`${root}/src/navigation.ts`, "utf8");
  const modules = readFileSync(`${root}/src/ModuleDockSettings.tsx`, "utf8");
  const directory = readFileSync(`${root}/src/CapabilityDirectory.tsx`, "utf8");

  assert.match(navigation, /defaultVisible: false/);
  assert.match(navigation, /plugin\.\$\{pluginSegment\}\.\$\{panelSegment\}/);
  assert.match(navigation, /encodeURIComponent\(value\)\.replace\(\/\\\.\/g, "%2E"\)/);
  assert.match(app, /pluginNavigationContributions/);
  assert.match(app, /navigationContributions/);
  assert.match(app, /void openPanel\(plugin\.name, panel\)/);
  assert.match(app, /tab\.panelId === pluginContribution\.panelId/);
  assert.match(app, /tab\.owner\.sessionId === active/);
  assert.match(app, /projectClient\.projectPanels\(\{ sessionId: projectSession\.id \}\)/);
  assert.doesNotMatch(modules, /item\.source === "core" \? copy\.core : copy\.plugin/,
    "routine sidebar controls avoid source architecture badges");
  assert.match(directory, /panelInDock\(plugin\.name, panel\.id\)/);
  assert.match(directory, /onTogglePanelInDock\(plugin\.name, panel\.id, !inDock\)/);
});

test("automation and conversation sidebars keep one context-column width", () => {
  const css = readFileSync(`${root}/src/App.css`, "utf8");
  assert.match(css, /\.workbench-sidebar\s*\{[\s\S]*?width:\s*286px;[\s\S]*?min-width:\s*286px;/,
    "the conversation directory owns the reference context-column width");
  assert.match(css, /\.sidebar\.automation-sidebar-shell\s*\{[\s\S]*?width:\s*286px;[\s\S]*?min-width:\s*286px;/,
    "automation does not fall back to the narrower legacy sidebar width");
  assert.match(css, /\.automation-sidebar-shell > \.brand-cluster\s*\{[\s\S]*?padding:\s*14px 12px 10px;/,
    "both modules align the shared brand and Space switcher to the same inset");
  assert.match(css, /@media \(max-width:\s*900px\)[\s\S]*?\.workbench-sidebar,[\s\S]*?\.sidebar\.automation-sidebar-shell[\s\S]*?width:\s*260px;/,
    "both context columns contract together on a smaller window");
});

test("extension screens remain owner-bound and never display a raw panel URL", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const dock = readFileSync(`${root}/src/ExtensionDock.tsx`, "utf8");
  const css = readFileSync(`${root}/src/ExtensionDock.css`, "utf8");
  const host = readFileSync(`${root}/src-tauri/src/lib.rs`, "utf8");

  assert.match(app, /activeExtensionTabForContext\(extensionDockState, extensionContext\)/);
  assert.match(app, /sessionsRef\.current\.find\(\(session\) => session\.id === projectSessionId\)/);
  assert.match(app, /if \(!projectSession \|\| sessionPlace\(projectSession\) !== "projects"\)/);
  assert.match(app, /projectClient\.projectPanels\(\{ sessionId: projectSession\.id \}\)/);
  assert.match(app, /detected\.panels\.find\(\(panel\) => panel\.plugin === pluginName && panel\.id === spec\.id\)/);
  assert.equal(
    app.match(/assertPanelLaunchContext\(\);/g)?.length,
    2,
    "project, client, zone, and plugin ownership are checked before and after the panel process wait",
  );
  assert.match(app, /sessionOpenRequestRef\.current !== launchGeneration/);
  assert.match(app, /assertDirectPanelLaunchContext\(\);/);
  assert.match(app, /cwd: projectSession\.cwd/, "settings-launched panels inherit a real project owner");
  assert.match(app, /publicPanelOrigin\(\(panelExtension \?\? webPreviewExtension\)!\.url\)/);
  assert.doesNotMatch(app, />\{panelExtension\.url\}</, "paths, queries, and URL tokens never become visible chrome");
  assert.match(app, /referrerPolicy="no-referrer"/);
  assert.match(app, /localWebPreviewUrl\(rawUrl\)/, "generic previews independently revalidate loopback URLs in Desktop");
  assert.match(app, /sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"/);
  assert.match(app, /tabs=\{dockTabs\}/, "owner-bound surfaces share one multi-tab Visual Dock");
  assert.match(app, /disabled=\{!activeSession\}/, "Workbench keeps an explicit extension-screen affordance before a result exists");
  assert.match(app, /contextExtensionTabs\.length === 0[\s\S]*<ExtensionViewLauncher/, "an empty extension screen asks the user which view to open");
  assert.match(app, /\{ id: "terminal" as const[\s\S]*\{ id: "browser" as const[\s\S]*\{ id: "files" as const/, "the focused workbench views are discoverable in a predictable order");
  assert.doesNotMatch(app, /\{ id: "workforce" as const/, "the game-like Agent Office is absent from the core workbench");
  assert.match(app, /invoke\("ensure_extension_window_width"\)/, "opening the dock asks the native shell to grow right when the monitor has room");
  assert.match(app, /setCurrentExtensionScreenVisible\(false\)/, "the dock header hides the screen without destroying its tabs");
  assert.match(app, /activeExtensionTabForContext\(extensionDockStateRef\.current, ownerContext\)/);
  assert.match(app, /sessionForeground && !dockHidden && visibleExtension\?\.dirty !== true/, "agent results stay in a background tab while an editor is dirty or the user collapsed the Dock");
  assert.match(app, /window\.addEventListener\("beforeunload", preventAccidentalClose\)/, "closing Desktop cannot silently discard a dirty presentation");
  assert.match(app, /const discardCurrentExtensionDraft = \(\): boolean =>/);
  assert.match(dock, /role="tablist"/);
  assert.match(dock, /aria-selected=\{tab\.id === activeTabId\}/);
  assert.match(dock, /aria-label=\{copy\.backToChat \?\? copy\.hide\}/);
  assert.match(dock, /DockIcon name="collapse"/, "dock hiding uses a panel-collapse affordance rather than a tab-close icon");
  assert.match(dock, /placement\?: "split" \| "stage"/);
  assert.match(app, /placement="stage"/, "Office promotes an opened document into its full main stage");
  assert.match(app, /!contextExtensionScreenVisible && \([\s\S]*officeHomeSurface/, "the low-frequency Office start page leaves the main area while a document is open");
  assert.match(dock, /role="menu"/, "the tab bar exposes an accessible add-tool menu");
  assert.match(app, /\{ id: "terminal" as const[\s\S]*\{ id: "browser" as const[\s\S]*\{ id: "files" as const/, "the add menu contains Terminal, Browser, and Files in that order");
  assert.match(app, /setArtifactRevisions\(revisionResult\.revisions\)/);
  assert.match(
    app,
    /report\?\.revisionId !== revisionId \|\| report\.snapshotDigest !== details\.content\.sha256/,
    "validation and export proof stay bound to the active Artifact revision",
  );
  assert.match(app, /artifactOpenRequestRef\.current \+= 1/);
  assert.match(host, /parse_local_panel_url\(candidate, port_hint\)/);
  assert.doesNotMatch(host, /text\.chars\(\)\.take\(/, "invalid panel output never reaches renderer-visible errors");
  assert.match(dock, /role="separator"/);
  assert.match(dock, /aria-valuemin=\{36\}/);
  assert.match(dock, /aria-valuemax=\{72\}/);
  const responsiveDock = css.match(/@container extension-work \(max-width: 1120px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.doesNotMatch(responsiveDock, /extension-primary[\s\S]*display:\s*none/, "medium windows keep the conversation visible behind the right drawer");
  assert.match(responsiveDock, /position:\s*relative/, "medium windows keep a true side-by-side split");
  assert.doesNotMatch(responsiveDock, /position:\s*absolute/, "the extension screen never overlays the workbench at medium widths");
  assert.doesNotMatch(responsiveDock, /extension-dock-mode-action[\s\S]*display:\s*none/, "medium windows keep the full-width escape hatch visible");
  assert.match(css, /\.extension-dock:focus-within/, "the selected tab and the actively edited content have separate visual states");
  assert.match(css, /\.extension-dock\.is-stage:not\(\.is-collapsed\)[\s\S]*flex:\s*1 1 100%[\s\S]*width:\s*100%/, "Office document and Browser tabs use the full stage instead of sharing it with the start page");
  assert.match(css, /container-name:\s*extension-dock/, "Office editor breakpoints measure the actual result surface");
  assert.match(css, /\.extension-dock\.is-collapsed[\s\S]*visibility:\s*hidden/, "collapsing keeps the mounted editor state while removing it visually");
  assert.match(dock, /showModeLabel\?: boolean/);
  assert.match(dock, /extension-dock-action-label/);
});

test("visible right-side work is an explicit chat target without leaking routing wrappers", () => {
  const app = readFileSync(`${root}/src/App.tsx`, "utf8");
  const css = readFileSync(`${root}/src/App.css`, "utf8");

  assert.match(app, /const visibleSessionWorkObject = useCallback/);
  assert.match(app, /activeRef\.current !== sessionId/);
  assert.match(app, /hiddenExtensionContextsRef\.current\.has\(contextKey\)/, "a collapsed Dock returns chat to its normal unscoped behavior");
  assert.match(app, /messageWithActiveWorkObject\(item, text\)/);
  assert.match(app, /const wireText = options\?\.wireText \?\? textWithActiveWorkObject/);
  assert.match(app, /c\.send\(sessionId, wireText, attachmentIntents, commandId\)/);
  assert.match(app, /c\.steer\(sessionId, wireText, turnId, steerCommandId\)/);
  assert.match(app, /wireText: next\.wireText/, "queued work keeps the target selected at submit time");
  assert.match(app, /userVisibleText\(/, "persisted routing envelopes are stripped at the renderer boundary");
  assert.match(app, /className="composer-active-work-object"/);
  assert.match(app, /作用于/);
  assert.match(css, /\.composer-active-work-object/);
  assert.match(css, /\.composer-active-work-object-name[\s\S]*text-overflow:\s*ellipsis/);
});
