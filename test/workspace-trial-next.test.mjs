import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { makeT } from "../src/i18n.ts";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { WorkspaceRpcWaitError } from "../src/workspace-dev-errors.ts";
import { workspaceQuestionDetails } from "../src/workspace-question-details.ts";
import { conversationPillState } from "../src/workspace-pill-state.ts";

const locale = "zh-Hant";
const t = makeT(locale);
const require = createRequire(import.meta.url);
const compiled = await build({
  stdin: { contents: 'export * from "./src/WorkspaceUserQuestion.tsx"; export * from "./src/WorkspaceShell.tsx"; export * from "./src/OnboardingEngineStep.tsx";', loader: "tsx", resolveDir: process.cwd() },
  platform: "node", format: "cjs", bundle: true, write: false, jsx: "automatic", external: ["react", "react-dom"],
  loader: { ".svg": "dataurl", ".css": "empty" },
});
const result = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(require, result, result.exports);
const { WorkspaceConversationCapsule, WorkspaceUserQuestion, engineRows } = result.exports;

const transientRead = { tool: "workspace_read", action: "read", cause: "transient", outcome: "failed", attempts: 2,
  retryable: true, technicalCode: "tool_error", target: "notes.md" };
const question = {
  id: "question-1", runId: "run-1", taskId: "task-1", reason: "tool_problem", header: "Question",
  question: "This step failed twice. Progress is saved. What should be corrected or clarified before continuing?", options: [],
  headingTarget: "notes.md", failures: [transientRead],
  choices: [{ action: "retry", recommended: true }, { action: "skip_step" }, { action: "stop" }],
};
const conversation = {
  pendingQuestion: question, sessionId: "session-1", runId: "run-1", state: "awaiting_user",
  taskState: "paused", history: [], resumeAdmission: { allowed: true, reason: null },
};
const action = { kind: "tool_problem", action: "retry" };

test("tool card uses approved actions and one primary button without raw diagnostics", () => {
  const mixed = { ...question, failures: [{ ...transientRead, error: "RAW_DONT_SHOW",
    target: "/foo/PRIVATE_FILE", technicalCode: "RAW_DONT_SHOW" }], headingTarget: "/foo/PRIVATE_FILE" };
  const html = renderToStaticMarkup(h(WorkspaceUserQuestion, {
    t, conversation: { ...conversation, pendingQuestion: mixed }, disabled: false, supported: true,
    onAnswer() {}, onRepair() {}, onDecide() {},
  }));
  assert.match(html, /步驟受阻|重試這次讀取/u);
  assert.match(html, /data-pill-target="blocked"/u);
  assert.equal((html.match(/hs-btn pri/g) ?? []).length, 1);
  assert.doesNotMatch(html, /RAW_DONT_SHOW|PRIVATE_FILE|Progress is saved/u);
});

test("unknown or corrupt failures cannot offer retries; checked ignores query and arbitrary payload", () => {
  const projected = workspaceQuestionDetails({ ...question, failures: [{ ...transientRead,
    action: "exec", outcome: "unknown", cause: "unknown_outcome" }], choices: [...question.choices, { action: "check_outcome" }],
    why: "token=not-ok", checked: [
      { source: "workspace_memory_search", result: "missing", query: null, secret: "not-ok" },
      { source: "workspace_context_lookup", result: "resolved", query: "/private" },
    ] });
  assert.deepEqual(projected.choices.map(choice => choice.action), ["skip_step", "stop", "check_outcome"]);
  assert.deepEqual(projected.checked, [{ source: "workspace_memory_search", result: "missing" }]);
  assert.equal(projected.why, undefined);
  assert.deepEqual(workspaceQuestionDetails({ ...question, failures: [transientRead, {}] }).choices, []);
});

test("ordinary clarification shows why, missing and verified sources in the current locale", () => {
  const pendingQuestion = { ...question, reason: "explicit", question: "Which environment?", why: "Two are active.",
    missing: "A target environment", checked: [{ source: "workspace_context_lookup", result: "ambiguous", query: null }],
    options: ["Staging", "Production"], canContinueWithAssumption: true };
  const html = renderToStaticMarkup(h(WorkspaceUserQuestion, {
    t, conversation: { ...conversation, pendingQuestion }, disabled: false, supported: true, assumptionDraft: "Use staging",
    onDecide() {}, onAnswer() {}, onRepair() {},
  }));
  for (const label of ["為什麼要問", "還缺什麼", "查過哪裡", "按此假設繼續", "工作空間上下文"]) assert(html.includes(label), html);
  assert.doesNotMatch(html, /<input|<textarea/u);
});

test("question explanations drop local paths and invisible characters on each field independently", () => {
  const safe = "Two options: Staging/Production. See https://example.org/guide.";
  for (const text of [safe, "测试/正式环境", "是否/何时上线", "測試／正式環境", "設為「繼續」"]) {
    const details = workspaceQuestionDetails({ why: text, missing: text });
    assert.equal(details.why, text);
    assert.equal(details.missing, text);
  }
  for (const unsafe of [
    "Open /Users/PRIVATE_FILE", "查看/Volumes/PRIVATE_FILE", "Location:/tmp/PRIVATE_FILE",
    "Use C:\\PRIVATE_FILE", "Use \\\\server\\PRIVATE_FILE", "Use ~/PRIVATE_FILE",
    "Near file:///PRIVATE_FILE", "Hidden\u200btext", "Hidden\u2060text", "Hidden\u034ftext",
    "查閱／Users／PRIVATE_FILE", "Near Ｃ：＼PRIVATE_FILE", "Under $HOME/PRIVATE_FILE", "Under ${HOME}/PRIVATE_FILE",
    "Open vscode://file/PRIVATE_FILE", "Open vscode-remote://server/PRIVATE_FILE", "Open smb://server/PRIVATE_FILE",
    "Open %2fUsers%2FPRIVATE_FILE", "Open %255CPRIVATE_FILE", "Check ../PRIVATE_FILE", "Check ..\\PRIVATE_FILE",
    "Use C:/PRIVATE_FILE", "Hidden\uFE0Ftext", "Open 50%/50% and C:/PRIVATE_FILE ❤️",
  ]) {
    const withWhy = workspaceQuestionDetails({ why: unsafe, missing: safe });
    const withMissing = workspaceQuestionDetails({ why: safe, missing: unsafe });
    assert.equal(withWhy.why, undefined, JSON.stringify(unsafe));
    assert.equal(withWhy.missing, safe);
    assert.equal(withMissing.why, safe);
    assert.equal(withMissing.missing, undefined, JSON.stringify(unsafe));
  }
  const html = renderToStaticMarkup(h(WorkspaceUserQuestion, {
    t, conversation: { ...conversation, pendingQuestion: { ...question, reason: "explicit",
      why: "Open /Users/PRIVATE_FILE", missing: "A target environment" } }, disabled: false, supported: true,
    onAnswer() {}, onRepair() {},
  }));
  assert.doesNotMatch(html, /PRIVATE_FILE/u);
  assert.match(html, /A target environment/u);
});

test("question cards keep ordinary labels, percentages and emoji visible", () => {
  for (const text of ["選項 A：本地，選項 B：云端", "Plan B:deploy", "50%/50%", "❤️"]) {
    const pendingQuestion = { ...question, reason: "explicit", why: text, missing: text };
    const html = renderToStaticMarkup(h(WorkspaceUserQuestion, {
      t, conversation: { ...conversation, pendingQuestion }, disabled: false, supported: true,
      onAnswer() {}, onRepair() {},
    }));
    assert.equal(html.split("<dd>" + text + "</dd>").length - 1, 2, text);
  }
});

test("pending unknown tool outcomes do not show untyped continuation choices", () => {
  const pendingQuestion = { ...question, options: ["Continue"], choices: [],
    failures: [{ action: "exec", outcome: "unknown", cause: "unknown_outcome" }] };
  const html = renderToStaticMarkup(h(WorkspaceUserQuestion, {
    t, conversation: { ...conversation, pendingQuestion }, disabled: false, supported: true, onAnswer() {}, onRepair() {}, onPause() {},
  }));
  assert.doesNotMatch(html, /<button[^>]*>Continue<\/button>/u);
  assert.match(html, /data-question-action="pause"/u);
});

function rpcFixture({ supported = true, unknown = false, pendingQuestion = question } = {}) {
  const calls = [];
  let requestId = 0;
  const snapshot = workspaceId => ({
    workspaceId, resourceGeneration: `generation-${workspaceId}`, selectedAgentId: "main", syntheticOnly: true, approvals: [],
    label: workspaceId, agents: [{ agentId: "main", state: "active", identity: { displayName: "Hara" }, runtime: { id: "pi" } }],
    connections: { revision: 1, defaultConnectionId: "pi-connection", connections: [] },
    conversation: { ...conversation, pendingQuestion: workspaceId === "A" ? pendingQuestion : null, revision: 3 },
  });
  const model = new WorkspaceDevModel({
    supportsCapability: name => name === "workspace.user-interaction.v1" || supported && name === "workspace.question-decisions.v1",
    async request(method, payload) {
      calls.push({ method, payload });
      if (method === "workspace.list") return { revision: 1, activeWorkspaceId: "A", syntheticOnly: true,
        workspaces: ["A", "B"].map(workspaceId => ({ workspaceId, label: workspaceId, role: "owner", active: true })) };
      if (method === "workspace.session.decide") {
        if (unknown) throw new WorkspaceRpcWaitError(method);
        return { runId: "run-2" };
      }
      if (method === "workspace.session.receipt") return { ...payload, resourceGeneration: payload.expectedGeneration, state: "unknown", runId: null };
      return snapshot(payload.workspaceId);
    },
  }, () => `request-${++requestId}`);
  return { calls, model };
}

test("decision RPC uses exact scope and nonce; unknown results verify the original without replay", async () => {
  const { calls, model } = rpcFixture({ unknown: true });
  await model.selectWorkspace("A");
  model.setDraft("retry");
  await model.decideQuestion(question.id, action);
  await model.decideQuestion(question.id, action);
  await model.verifyPending();
  const writes = calls.filter(row => row.method === "workspace.session.decide");
  assert.deepEqual(writes.map(row => row.payload), [{ workspaceId: "A", expectedGeneration: "generation-A", agentId: "main",
    questionId: "question-1", requestId: "request-1", decision: action }]);
  assert(calls.filter(row => row.method === "workspace.session.receipt").every(row => row.payload.requestId === "request-1"));
  assert.equal(model.getSnapshot().pendingUnknown, true);
  assert.equal(model.getSnapshot().draft, "retry");
});

test("old capability, stale view and unoffered action produce no decision write", async () => {
  const legacy = rpcFixture({ supported: false });
  await legacy.model.selectWorkspace("A");
  await legacy.model.decideQuestion(question.id, action);
  assert.equal(legacy.calls.some(row => row.method === "workspace.session.decide"), false);
  const current = rpcFixture();
  await current.model.selectWorkspace("A");
  await current.model.decideQuestion(question.id, { kind: "tool_problem", action: "check_outcome" });
  await current.model.selectWorkspace("B");
  await current.model.decideQuestion(question.id, action);
  assert.equal(current.calls.some(row => row.method === "workspace.session.decide"), false);
});

test("assumption requires the matching draft and explicit Host permission", async () => {
  const q = { ...question, reason: "explicit", canContinueWithAssumption: true };
  const { calls, model } = rpcFixture({ pendingQuestion: q });
  await model.selectWorkspace("A");
  model.setDraft("Use staging");
  await model.decideQuestion(q.id, { kind: "continue_with_assumption", assumption: "Use production" });
  await model.decideQuestion(q.id, { kind: "continue_with_assumption", assumption: "Use staging" });
  assert.deepEqual(calls.filter(row => row.method === "workspace.session.decide").map(row => row.payload.decision),
    [{ kind: "continue_with_assumption", assumption: "Use staging" }]);
  assert.equal(model.getSnapshot().draft, "");
});

const pillInput = { disconnected: false, busy: false, trace: null, blocked: false, rateLimitCard: false,
  folder: false, question: false, approval: false, async: false };
test("floating nameplate uses truthful, exclusive states with no untrusted target labels", () => {
  assert.equal(conversationPillState(pillInput), null);
  const active = { seq: 2, kind: "tool_call", toolName: "workspace_read", targetLabel: "notes.md" };
  const trace = { delivery: "live", phase: "tool", active: [active], waitingFor: null };
  assert.equal(conversationPillState({ ...pillInput, busy: true, trace }).value, "notes.md");
  assert.equal(conversationPillState({ ...pillInput, busy: true, trace: { ...trace, active: [{ ...active, targetLabel: "/secret" }] } }).value, undefined);
  assert.equal(conversationPillState({ ...pillInput, busy: true, trace: { ...trace, delivery: "buffered" } }).copy, "buffered");
  assert.equal(conversationPillState({ ...pillInput, busy: true }).copy, "working");
  assert.equal(conversationPillState({ ...pillInput, rateLimitCard: true }).copy, "rateLimited");
  assert.equal(conversationPillState({ ...pillInput, approval: true, folder: true, question: true }).target, "folder");
  assert.equal(conversationPillState({ ...pillInput, blocked: true, folder: true }).kind, "blocked");
  assert.equal(conversationPillState({ ...pillInput, disconnected: true, blocked: true, busy: true }), null);
  assert.equal(conversationPillState({ ...pillInput, finished: { state: "completed", events: [] } }).copy, "done");
});

test("only the idle capsule owns Inspector and only off-screen state adds the jump hint", () => {
  const props = { name: "Dora", avatar: null, label: "Manage", expanded: false, onOpen() {} };
  assert.match(renderToStaticMarkup(h(WorkspaceConversationCapsule, props)), /aria-controls="workspace-inspector"/);
  for (const outside of [true, false]) {
    const html = renderToStaticMarkup(h(WorkspaceConversationCapsule, { ...props,
      activity: { kind: "blocked", label: "Wait", hint: "Jump", outside, jump() {} } }));
    assert.doesNotMatch(html, /aria-expanded|workspace-inspector|stop/i);
    assert.equal(html.includes("hd-pill-jump"), outside);
  }
});

test("onboarding distinguishes path/incomplete from missing and never shows a raw reason", () => {
  const runtime = { runtimeId: "cursor", label: "Cursor", state: "not_installed", registered: false, use: "unavailable", unavailableReason: "not_installed" };
  const input = { connections: { connections: [] }, runtimes: { options: [runtime], detection: { incomplete: [] } } };
  assert.equal(engineRows(input, {}, false, t)[1].detail, t("ws.rf.reason.not_installed"));
  for (const item of [{ ...runtime, path: "/fixture/executable" }, { ...runtime, unavailableReason: "detection_failed" }])
    assert.equal(engineRows({ ...input, runtimes: { ...input.runtimes, options: [item] } }, {}, false, t)[1].detail, t("ws.rf.reason.detection_failed"));
  assert.equal(engineRows({ ...input, runtimes: { ...input.runtimes, detection: { incomplete: ["cursor"] } } }, {}, false, t)[1].detail, t("ws.rf.reason.detection_failed"));
});
