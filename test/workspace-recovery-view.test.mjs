import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { makeT } from "../src/i18n.ts";
import { CONNECTION_RECOVERY_REASONS, connectionRecoveryReason, workspaceConversationReplying, workspaceRecoveryIdentity, workspaceRecoveryPromptVisible } from "../src/workspace-resume.ts";
const require = createRequire(import.meta.url);
const bundled = await build({ stdin: { contents: 'export * from "./src/WorkspaceTaskRecovery.tsx";export * from "./src/WorkspaceBoot.tsx";export {default as WorkspaceRuntimeSettings} from "./src/WorkspaceRuntimeSettings.tsx";', resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "tsx" },
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], loader: { ".css": "empty", ".svg": "dataurl" }, write: false });
const module = { exports: {} };new Function("require", "module", "exports", bundled.outputFiles[0].text)(require, module, module.exports);
const { WorkspaceTaskRecovery, WorkspaceTaskActivity, WorkspaceBoot, WorkspaceRuntimeSettings } = module.exports, { createElement: h } = require("react"), { renderToStaticMarkup: render } = require("react-dom/server");
test("blocked and error checkpoints replace replying even while a physical request is still running or draining", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) for (const state of ["running", "draining", "blocked", "error", "failed"]) for (const taskState of ["blocked", "error", "failed"]) {
    const t = makeT(locale), conversation = { state, taskState, blockReason: "Synthetic budget limit <exceeded>", resumeAdmission: { allowed: false, reason: "run_tokens" } };
    assert.equal(workspaceConversationReplying(conversation), false);
    assert.equal(render(h(WorkspaceTaskActivity, { conversation, name: "Hara", t })), "");
    const card = render(h(WorkspaceTaskRecovery, { conversation, t, disabled: false, onContinue() {}, onRepair() {} }));
    assert.ok(card.includes('role="alert"')); assert.ok(card.includes(t("ws.resume.failureUnknown"))); assert.doesNotMatch(card, /Synthetic budget limit/);
    assert.ok(card.includes(t("ws.resume.budget"))); assert.ok(/<button[^>]*disabled/.test(card));
  }
});
test("only active work shows replying; completion, cancellation and a retained question stop it without dropping the transport lock", () => {
  const t = makeT("zh-Hans");
  for (const state of ["running", "draining"]) {
    const active = { state, taskState: "running" };
    assert.ok(render(h(WorkspaceTaskActivity, { conversation: active, name: "Hara", t })).includes(t(state === "draining" ? "ws.draining" : "ws.replying", { name: "Hara" })));
    for (const taskState of ["paused", "awaiting_user", "awaiting_review", "completed", "cancelled", "interrupted"]) {
      const stopped = { state, taskState };
      assert.equal(render(h(WorkspaceTaskActivity, { conversation: stopped, name: "Hara", t })), "");
      assert.equal(stopped.state, state, "rendering must not clear the host's physical-operation lock");
    }
  }
  for (const state of ["error", "failed"]) {
    const conversation = { state, taskState: null, blockReason: "Synthetic failure" };
    assert.equal(render(h(WorkspaceTaskActivity, { conversation, name: "Hara", t })), "");
    assert.ok(render(h(WorkspaceTaskRecovery, { conversation, t, disabled: false, onContinue() {}, onRepair() {} })).includes(t("ws.resume.failureUnknown")));
  }
});
test("all connection recovery reasons replace generic continuation with repair guidance in three languages", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) for (const reason of CONNECTION_RECOVERY_REASONS) {
    const t = makeT(locale), conversation = { state: "blocked", resumeAdmission: { allowed: false, reason }, blockReason: "private raw provider body" };
    const html = render(h(WorkspaceTaskRecovery, { conversation, t, disabled: false, continueDisabled: true, onContinue() {}, onRepair() {} }));
    assert.ok(html.includes(t("ws.resume.repairAction")));assert.ok(html.includes(t(`ws.resume.${reason}`)));assert.ok(html.includes(t("ws.resume.repairBody")));
    assert.equal(html.includes(t("ws.resume.action")), false);assert.equal(html.includes("private raw provider body"), false);
    assert.equal(/<button[^>]*disabled/.test(html), false, 'repair settings must stay available without a working model connection');
  }
});
test("old 404 snapshots get a repair card while transient and budget pauses retain their distinct continuation behavior", () => {
  const t = makeT("zh-Hans"), props = { t, disabled: false, onContinue() {}, onRepair() {} };
  const legacy = { state: "blocked", blockReason: "[openai error] 404 The requested model does not support the agent plan feature" };
  assert.equal(connectionRecoveryReason(legacy), "connection_model_unavailable");
  assert.ok(render(h(WorkspaceTaskRecovery, { ...props, conversation: legacy })).includes(t("ws.resume.repairAction")));
  for (const conversation of [{ state: "blocked", blockReason: "[openai error] network timeout", resumeAdmission: { allowed: true, reason: null } },
    { state: "blocked", resumeAdmission: { allowed: false, reason: "run_tokens" } }]) {
    const html = render(h(WorkspaceTaskRecovery, { ...props, conversation }));assert.ok(html.includes(t("ws.resume.action")));
    assert.equal(/<button[^>]*disabled/.test(html), conversation.resumeAdmission.allowed === false);
  }
  assert.equal(connectionRecoveryReason({ state: "blocked", blockReason: "Tool result: 404 file missing" }), null);
});
test("legacy 429 recovery inspects allowance evidence rather than rate-window quotas or appended hints", () => {
  const t = makeT("en"), props = { t, disabled: false, onContinue() {}, onRepair() {} };
  for (const message of ["exceeded your requests per minute quota", "requests per minute quota exhausted", "You exceeded your current quota", "每分鐘請求配額耗盡"]) for (const prefix of /per|每/.test(message) ? ["429 ", ""] : ["429 "]) {
    const conversation = { state: "blocked", blockReason: `[openai error] ${prefix}${message} — the provider reported this account allowance or balance is exhausted; select another authorized connection or wait for its reset` };
    assert.equal(connectionRecoveryReason(conversation), null);
    assert.ok(render(h(WorkspaceTaskRecovery, { ...props, conversation })).includes(t("ws.resume.action")));
  }
  for (const message of ["insufficient quota", "account balance is exhausted", "账户额度已用尽", "帳戶配額已耗盡"]) {
    assert.equal(connectionRecoveryReason({ state: "blocked", blockReason: `[openai error] 429 ${message}` }), "connection_quota_exhausted");
  }
  assert.equal(connectionRecoveryReason({ state: "blocked", blockReason: "[openai error] 429 rate limit", resumeAdmission: { allowed: false, reason: "connection_quota_exhausted" } }), "connection_quota_exhausted", "structured insufficient_quota evidence takes precedence");
});

test("boot shows a fixed diagnostic and attempt receipt, then disables reconnect during every in-flight phase", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale);
    for (const phase of ["failed", "connecting", "handshake", "loading"]) {
      const busy = phase !== "failed", html = render(h(WorkspaceBoot, { t, mode: "workspace", onReconnect() {}, view: { phase, attempt: 2, diagnostic: busy ? null : "CORE_EXITED", model: null, root: "" } }));
      assert.ok(html.includes(t("ws.boot.attempt", { n: 2 })));assert.ok(html.includes('role="status"'));
      assert.equal(/<button[^>]*disabled/.test(html), busy);assert.ok(html.includes(t(busy ? "ws.boot.reconnecting" : "ws.reconnect")));
      assert.equal(html.includes("CORE_EXITED"), !busy);assert.equal(html.includes("token"), false);
    }
  }
});

test("the engine-free update slot appears only on a failed formal Workspace startup (HARA-FB-001698)", () => {
  const t = makeT("en"), update = h("i", { id: "boot-update-slot" });
  for (const [phase, mode, shown] of [["failed", "workspace", true], ["connecting", "workspace", false], ["loading", "workspace", false], ["failed", "lab", false]]) {
    const html = render(h(WorkspaceBoot, { t, mode, onReconnect() {}, update, view: { phase, attempt: 1, diagnostic: phase === "failed" ? "CORE_CONNECT_FAILED" : null, model: null, root: "" } }));
    assert.equal(html.includes("boot-update-slot"), shown, `${mode}/${phase}`);
  }
});

test("a stopped task explains physical cleanup and keeps continuation locked until the next idle snapshot", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) for (const state of ["running", "draining"]) {
    const t = makeT(locale), conversation = { state, taskState: "blocked", blockReason: "Synthetic stop", resumeAdmission: { allowed: true, reason: null } };
    const props = { t, disabled: false, continueDisabled: false, onContinue() { throw new Error("must not auto-continue"); }, onRepair() {} };
    const busy = render(h(WorkspaceTaskRecovery, { ...props, conversation }));
    assert.ok(busy.includes(t("ws.resume.finishing"))); assert.ok(/<button[^>]*disabled/.test(busy));
    assert.equal(render(h(WorkspaceTaskActivity, { conversation, name: "Hara", t })), "");
    const idle = render(h(WorkspaceTaskRecovery, { ...props, conversation: { ...conversation, state: "blocked" } }));
    assert.equal(idle.includes(t("ws.resume.finishing")), false); assert.equal(/<button[^>]*disabled/.test(idle), false);
  }
});

test("error and failed checkpoints always explain the failure, including a missing reason and typed connection repair", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) for (const taskState of ["error", "failed"]) for (const state of ["blocked", "running", "draining", "error", "failed"]) {
    const t = makeT(locale), props = { t, disabled: false, onContinue() {}, onRepair() {} };
    for (const blockReason of [undefined, null, "", "   ", "Synthetic failure <details>"]) {
      const conversation = { state, taskState, blockReason };
      const html = render(h(WorkspaceTaskRecovery, { ...props, conversation }));
      assert.ok(html.includes('role="alert"'));
      assert.ok(html.includes(t("ws.resume.failureUnknown"))); assert.doesNotMatch(html, /Synthetic failure/);
      assert.equal(html.includes("<details>"), false);
    }
    for (const reason of CONNECTION_RECOVERY_REASONS) {
      const conversation = { state, taskState, blockReason: "SYNTHETIC_PRIVATE_PROVIDER_BODY", resumeAdmission: { allowed: false, reason } };
      const html = render(h(WorkspaceTaskRecovery, { ...props, conversation }));
      assert.ok(html.includes('role="alert"')); assert.ok(html.includes(t(`ws.resume.${reason}`)));
      assert.ok(html.includes(t("ws.resume.repairAction"))); assert.equal(html.includes("SYNTHETIC_PRIVATE_PROVIDER_BODY"), false);
      assert.equal(/<button[^>]*disabled/.test(html), false, "settings repair stays available while the old action finishes");
    }
  }
});


test("legacy failed conversation states without a task checkpoint still show an explicit fallback reason", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) for (const state of ["error", "failed"]) {
    const t = makeT(locale), conversation = { state, taskState: null, blockReason: null };
    const html = render(h(WorkspaceTaskRecovery, { conversation, t, disabled: false, onContinue() {}, onRepair() {} }));
    assert.ok(html.includes('role="alert"')); assert.ok(html.includes(t("ws.resume.failureUnknown")));
    assert.equal(render(h(WorkspaceTaskActivity, { conversation, name: "Hara", t })), "");
  }
});


test("cleared history hides the Soft Dark resume card even when Core still reports a blocked attempt", () => {
  const t = makeT("zh-Hans"), props = { t, disabled: false, onContinue() {}, onRepair() {} };
  const conversation = { state: "blocked", taskState: "blocked", runId: "run-1", taskId: "task-1", sessionId: "session-1",
    history: [], resumeAdmission: { allowed: true, reason: null }, blockReason: "Synthetic stop" };
  assert.equal(workspaceRecoveryPromptVisible(conversation), false);
  assert.equal(render(h(WorkspaceTaskRecovery, { ...props, conversation })), "");
});

test("explicit dismiss / new chat suppresses the resume card for that run identity only", () => {
  const t = makeT("zh-Hans"), props = { t, disabled: false, onContinue() { throw new Error("must not continue"); }, onRepair() {} };
  const conversation = { state: "blocked", taskState: "blocked", runId: "run-keep", taskId: "task-keep", sessionId: "session-1",
    history: [{ role: "user", content: "hi" }], resumeAdmission: { allowed: true, reason: null }, blockReason: "Synthetic stop" };
  assert.equal(workspaceRecoveryIdentity(conversation), "run:run-keep");
  assert.ok(workspaceRecoveryPromptVisible(conversation, null));
  const shown = render(h(WorkspaceTaskRecovery, { ...props, conversation, onDismiss() {} }));
  assert.ok(shown.includes(t("ws.resume.action")));
  assert.ok(shown.includes(t("ws.resume.dismiss")));
  assert.ok(shown.includes('data-recovery-dismiss="true"'));
  assert.equal(workspaceRecoveryPromptVisible(conversation, "run:run-keep"), false);
  assert.equal(render(h(WorkspaceTaskRecovery, { ...props, conversation, dismissedIdentity: "run:run-keep", onDismiss() {} })), "");
  const newer = { ...conversation, runId: "run-next" };
  assert.ok(workspaceRecoveryPromptVisible(newer, "run:run-keep"));
  assert.ok(render(h(WorkspaceTaskRecovery, { ...props, conversation: newer, dismissedIdentity: "run:run-keep", onDismiss() {} })).includes(t("ws.resume.action")));
});

test("connection repair cards also expose start-new-chat dismiss without auto-resume", () => {
  const t = makeT("zh-Hans");
  const conversation = { state: "blocked", resumeAdmission: { allowed: false, reason: "connection_quota_exhausted" },
    history: [{ role: "user", content: "hi" }], runId: "run-quota" };
  const html = render(h(WorkspaceTaskRecovery, { conversation, t, disabled: false, onContinue() { throw new Error("no"); },
    onRepair() {}, onDismiss() {} }));
  assert.ok(html.includes(t("ws.resume.repairAction")));
  assert.ok(html.includes(t("ws.resume.dismiss")));
  assert.equal(html.includes(t("ws.resume.action")), false);
});

test("unknown tool results hide generic continue while preserving explicit recovery actions", () => {
  const conversation = { state: "blocked", taskState: "interrupted", runId: "run-1", history: [{ role: "user", content: "Start the task" }] };
  const failure = { action: "exec", outcome: "unknown", cause: "unknown_outcome" };
  const recoveryQuestion = { id: "question-1", reason: "tool_problem", canContinue: true };
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale);
    const props = { t, disabled: false, onContinue() {}, onRepair() {}, onAnswerRecovery() {}, onDismiss() {} };
    const renderRecovery = (details, actions = {}) => render(h(WorkspaceTaskRecovery, { ...props, ...actions,
      conversation: { ...conversation, recoveryQuestion: { ...recoveryQuestion, ...details } } }));
    for (const rawFailures of [[failure], [{ outcome: "unknown" }]]) {
      const html = renderRecovery({ failures: rawFailures });
      assert.ok(html.includes(t("ws.question.outcome.unknown")));
      assert.ok(html.includes(t("ws.resume.answerQuestion")));
      assert.ok(html.includes(t("ws.resume.dismiss")));
      assert.ok(!html.includes(t("ws.resume.action")));
    }
    const html = renderRecovery({ failures: [failure], choices: [{ action: "retry" }, { action: "check_outcome" }, { action: "skip_step" }, { action: "stop" }] }, { onDecide() {} });
    for (const action of ["check_outcome", "skip_step", "stop"]) assert.ok(html.includes(t("ws.question.recover." + action)));
    assert.ok(!html.includes(t("ws.question.recover.retry")));
    assert.ok(!html.includes(t("ws.resume.action")));
    const known = renderRecovery({ failures: [{ action: "read", outcome: "failed", cause: "transient" }] });
    assert.ok(known.includes(t("ws.resume.action")));
  }
});

test("native turn failures expose localized causes, explicit Retry and only relevant secondary actions", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) for (const kind of ["project_not_trusted", "runtime_auth_required", "command_failed", "spawn_failed", "timeout", "runtime_unavailable"]) {
    const t = makeT(locale), code = kind === "runtime_unavailable" ? "command_not_found" : kind;
    const conversation = { state: "blocked", taskState: "blocked", blockReason: `codex Runtime failed (${code}); no fallback was selected`, history: [{ role: "user", content: "finish the original task" }], resumeAdmission: { allowed: true } };
    const events = [], props = { conversation, t, disabled: false, runtimeId: "codex", onContinue() { events.push("retry"); }, onRepair() { events.push("repair"); }, onLogin() { events.push("login"); }, onRescan() { events.push("rescan"); }, onRuntimeSettings() { events.push("settings"); } };
    const html = render(h(WorkspaceTaskRecovery, props));
    assert.ok(html.includes(`data-failure-kind="${kind}"`));
    assert.ok(html.includes(t(`ws.resume.runtime.${kind}.title`)));
    assert.ok(html.includes(t(`ws.resume.runtime.${kind}.body`)));
    assert.ok(html.includes(t("ws.resume.runtime.body"))); assert.ok(html.includes(t("ws.resume.retry")));
    assert.equal(html.includes("no fallback was selected"), false); assert.equal(/Raft/i.test(html), false);
    assert.equal(html.includes(t("ws.resume.codexLogin")), kind === "runtime_auth_required");
    assert.equal(html.includes(t("ws.runtimeAccess.install")), kind === "runtime_unavailable");
    assert.equal(html.includes(t("ws.runtimeAccess.rescan")), kind === "runtime_unavailable");
    const buttons = [];
    const walk = node => { if (Array.isArray(node)) return node.forEach(walk); if (!node?.props) return; if (node.type === "button") buttons.push(node); walk(node.props.children); };
    walk(WorkspaceTaskRecovery(props));
    assert.deepEqual(events, [], "rendering never runs a retry or login");
    const retry = buttons.find(button => button.props["data-recovery-retry"] === "true");
    assert.equal(retry.props.disabled, false); retry.props.onClick(); assert.deepEqual(events, ["retry"]);
    assert.equal(conversation.blockReason.includes(code), true, "the original checkpoint is retained");
    if (kind === "runtime_auth_required") { buttons[1].props.onClick(); assert.deepEqual(events, ["retry", "login"]); }
    for (const lock of [{ disabled: true }, { continueDisabled: true }, { conversation: { ...conversation, state: "draining" } }, { conversation: { ...conversation, resumeAdmission: { allowed: false, reason: "run_tokens" } } }]) {
      assert.match(render(h(WorkspaceTaskRecovery, { ...props, ...lock })), /data-recovery-retry="true"[^>]*disabled/);
    }
  }
});

test("legacy Codex diagnostics map to safe categories without echoing raw stderr or guessing a generic failure", () => {
  const t = makeT("en");
  for (const [blockReason, kind] of [["Not inside a trusted directory and --skip-git-repo-check was not specified. PRIVATE_PATH", "project_not_trusted"], ["websocket 401 Unauthorized PRIVATE_ACCOUNT", "runtime_auth_required"], ["codex Runtime failed (command_failed); no fallback was selected PRIVATE_ACCOUNT", "command_failed"]]) {
    const html = render(h(WorkspaceTaskRecovery, { conversation: { state: "blocked", blockReason }, runtimeId: "codex", t, disabled: false, onContinue() {}, onRepair() {} }));
    assert.ok(html.includes(`data-failure-kind="${kind}"`)); assert.equal(html.includes("PRIVATE_"), false);
    if (kind === "command_failed") { assert.ok(html.includes("cannot be determined")); assert.equal(html.includes(t("ws.resume.runtime.project_not_trusted.title")), false); }
  }
});


test("host Codex hides login CTAs in recovery and Runtime Settings", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t=makeT(locale), conversation={state:"blocked",taskState:"blocked",blockReason:"codex Runtime failed (runtime_auth_required); no fallback was selected",history:[{role:"user",content:"hi"}],resumeAdmission:{allowed:true}};
    const card=render(h(WorkspaceTaskRecovery,{conversation,t,disabled:false,runtimeId:"codex",loginSource:"host",onContinue(){},onRepair(){},onLogin(){throw Error("host login CTA must stay hidden");}}));
    assert.ok(card.includes(t("ws.resume.retry")));assert.equal(card.includes(t("ws.resume.codexLogin")),false);
    const before=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
    Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem:()=>locale}});
    try {
      const workspace={workspaceId:"fixture",resourceGeneration:"one",runtimes:{options:[{runtimeId:"codex",label:"Codex",registered:true,loginSource:"host",generalAgentDriverAvailable:true}],operations:[]}};
      const settings=render(h(WorkspaceRuntimeSettings,{workspace,model:{codexLoginInstructions(){throw Error("host guidance unavailable");}}}));
      assert.equal(settings.includes(t("ws.resume.loginCommand")),false);
    } finally {if(before)Object.defineProperty(globalThis,"localStorage",before);else delete globalThis.localStorage;}
  }
});
test("registered Codex exposes separate private-login guidance in all three languages without starting login", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => locale } });
    try {
      const t = makeT(locale), workspace = { workspaceId: "fixture", resourceGeneration: "one", runtimes: { options: [{ runtimeId: "codex", label: "Codex", registered: true, generalAgentDriverAvailable: true }], operations: [] } };
      const html = render(h(WorkspaceRuntimeSettings, { workspace, model: { codexLoginInstructions() { throw new Error("must await an explicit click"); } } }));
      assert.ok(html.includes(t("ws.resume.codexLogin"))); assert.ok(html.includes(t("ws.resume.loginGuide")));
      assert.ok(html.includes(t("ws.resume.loginCommand"))); assert.equal(html.includes("CODEX_HOME="), false);
      assert.equal(/ws\.resume\.|Raft/.test(html), false);
    } finally { if (previous) Object.defineProperty(globalThis, "localStorage", previous); else delete globalThis.localStorage; }
  }
});


test("one-shot continuation wording stays scoped to native failures and preserves generic task recovery", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), html = render(h(WorkspaceTaskRecovery, { conversation: { state: "blocked", blockReason: "Synthetic task checkpoint" }, runtimeId: "pi", t, disabled: false, onContinue() {}, onRepair() {} }));
    assert.ok(html.includes(t("ws.resume.body"))); assert.equal(html.includes(t("ws.resume.runtime.body")), false);
  }
});

test("native context and restore failure have a three-language new-session exit without generic failure or retry", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) for (const full of [true, false]) {
    const t = makeT(locale), conversation = { state: "blocked", taskState: full ? "paused" : "blocked", history: [{ role: "user", content: "retained" }],
      blockReason: full ? "Native context limit reached. Open a new session to continue." : "codex Runtime failed (codex_resume_failed_history_preserved)",
      nativeSession: { status: full ? "new_session_required" : "recovery_needed" } };
    const html = render(h(WorkspaceTaskRecovery, { conversation, t, disabled: false, runtimeId: "codex", onContinue() {}, onRepair() {}, onNewSession() {} }));
    assert.ok(html.includes(t("ws.native.new"))); assert.ok(html.includes(t(full ? "ws.native.limitBody" : "ws.native.recoveryBody")));
    assert.ok(html.includes('role="status"')); assert.equal(html.includes('role="alert"'), false); assert.equal(html.includes("data-recovery-retry"), false);
    assert.equal(html.includes("codex_resume_failed_history_preserved"), false);
    const busy = render(h(WorkspaceTaskRecovery, { conversation: { ...conversation, state: "draining" }, t, disabled: false, onContinue() {}, onRepair() {}, onNewSession() {} }));
    assert.ok(/<button[^>]*disabled/.test(busy));
  }
});

test("only current Codex origin evidence renders the reset card in each locale", () => {
 const terminal = {sessionId:"session",runId:"run",attemptId:"attempt",runtime:{id:"codex"},state:"error",events:[{kind:"queued"}]};
 const failure = {kind:"runtime_session_origin_mismatch",runId:"run",attemptId:"attempt",action:"new_native_session"};
 const messages = {en:"Core says the saved session came from another environment.",
  "zh-Hans":"Core 合成提示：已保存的会话来源不同。","zh-Hant":"Core 合成提示：已保存的會話來源不同。"};
 for (const locale of Object.keys(messages)) {
  const t = makeT(locale);
  const conversation = {state:"blocked",sessionId:"session",runId:"run",history:[{role:"user"}],
    blockReason:messages[locale],nativeSession:{runtimeId:"codex",status:"ready"},nativeSessionFailure:failure};
  const props = {conversation,runtimeStages:[terminal],t,disabled:false,onContinue(){},onRepair(){},onNewSession(){}};
  const html = render(h(WorkspaceTaskRecovery,props));
  assert.match(html,/data-recovery="native-origin"/);
  assert.ok(html.includes(t("ws.native.originMismatch")) && html.includes(t("ws.native.recoveryTitle")));
  assert.equal(html.includes(messages[locale]), false);
  assert.ok(render(h(WorkspaceTaskRecovery,{...props,conversation:{...conversation,blockReason:null}})).includes(t("ws.native.originMismatch")));
  assert.equal((html.match(/data-new-native-session/g)??[]).length,1);
  assert.doesNotMatch(html,/data-recovery-retry/);
  assert.doesNotMatch(render(h(WorkspaceTaskRecovery,{...props,onNewSession:undefined})),/data-new-native-session/);
  assert.match(render(h(WorkspaceTaskRecovery,{...props,disabled:true})),/data-new-native-session="true" disabled=""/);
  for (const patch of [{nativeSessionFailure:undefined}, {runId:"other"}, {nativeSessionFailure:{...failure,action:"unknown"}},
    {nativeSessionFailure:{...failure,attemptId:"other"}}, {nativeSession:{runtimeId:"codex",status:"empty"}}, {state:"running"}]) {
   assert.doesNotMatch(render(h(WorkspaceTaskRecovery,{...props,conversation:{...conversation,...patch}})),/data-recovery="native-origin"/);
  }
  assert.doesNotMatch(render(h(WorkspaceTaskRecovery,{...props,runtimeStages:[terminal,{...terminal,attemptId:"newer"}]})),/data-recovery="native-origin"/);
  assert.doesNotMatch(render(h(WorkspaceTaskRecovery,{...props,runtimeStages:[{...terminal,events:[{kind:"tool_call"}]}]})),/data-recovery="native-origin"/);
 }
});
