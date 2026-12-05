import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { WorkspaceDevModel, canFollowUpQuestion, workspaceAsyncAsks } from "../src/workspace-dev-state.ts";
import { WorkspaceRpcWaitError } from "../src/workspace-dev-errors.ts";
import { workspaceConversationReplying } from "../src/workspace-resume.ts";
import { QUESTION_WITHDRAWAL_CAPABILITY, closedInteractions, currentRunClosedInteractions, localInteractionClock } from "../src/workspace-interaction-lifecycle.ts";
import { questionOptionRows, workspaceQuestionDetails } from "../src/workspace-question-details.ts";
import { makeT } from "../src/i18n.ts";
const require = createRequire(import.meta.url);
const bundled = await build({ stdin: { contents: 'export * from "./src/WorkspaceUserQuestion.tsx";export * from "./src/WorkspaceRpcErrorNotice.tsx";export * from "./src/WorkspaceTaskRecovery.tsx";export * from "./src/WorkspaceLocalChannels.tsx";export * from "./src/WorkspaceClosedInteraction.tsx";', resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "tsx" },
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], loader: { ".css": "empty", ".svg": "dataurl" }, write: false });
const module = { exports: {} }; new Function("require", "module", "exports", bundled.outputFiles[0].text)(require, module, module.exports);
const { WorkspaceRpcErrorNotice, WorkspaceUserQuestion, WorkspaceAsyncQuestions, WorkspaceQuestionOptions, WorkspaceTaskActivity, WorkspaceTaskRecovery, LocalChannelThread, WorkspaceClosedInteraction, WorkspaceToolFailureDetails, useInteractionSlots } = module.exports;
const { createElement: h } = require("react"), { renderToStaticMarkup: render } = require("react-dom/server");
const q = { id: "question-1", reason: "lookup_missing", question: "Which <colleague> & item?", options: ["Alpha <script>", "Beta"], taskId: "task-1", runId: "run-1" };
const conversation = { state: "awaiting_user", taskState: "paused", pendingQuestion: q, resumeAdmission: { allowed: true, reason: null } };
function fixture({ supported = true, unknown = false, budget = true, interactionLifecycle = false, closed = [] } = {}) {
  const calls = []; let serial = 0, current = "A";
  const snapshot = workspaceId => ({ workspaceId, resourceGeneration: `gen-${workspaceId}`, label: workspaceId, selectedAgentId: "main", syntheticOnly: true,
    agents: [{ agentId: "main", kind: "main", state: "active", identity: { displayName: "Hara" }, runtime: { id: "pi", available: true } }],
    connections: { revision: 1, defaultConnectionId: "synthetic", connections: [] }, approvals: [],
    conversation: { ...conversation, sessionId: `${workspaceId}-main`, revision: 1, taskId: "task-1", runId: "run-1", objective: "Synthetic", history: [], pastTaskCount: 0,
      usage: { modelCalls: 2, inputTokens: 200, outputTokens: 40 }, runUsage: { modelCalls: 2, inputTokens: 200, outputTokens: 40 }, completion: { state: "awaiting_user" },
      pendingQuestion: workspaceId === "A" ? q : null, closedInteractions: closed, resumeAdmission: { allowed: budget, reason: budget ? null : "run_tokens" } } });
  const rpc = { supportsCapability: capability => supported && capability === "workspace.user-interaction.v1" || interactionLifecycle && capability === "workspace.interaction-lifecycle.v1", async request(method, params) {
    calls.push({ method, params });
    if (method === "workspace.list") return { revision: 1, activeWorkspaceId: current, syntheticOnly: true,
      workspaces: ["A", "B"].map(workspaceId => ({ workspaceId, label: workspaceId, role: "owner", active: true })) };
    if (["workspace.select", "workspace.snapshot", "workspace.agent.select"].includes(method)) { current = params.workspaceId; return snapshot(current); }
    if (method === "workspace.session.answer" && unknown) throw new WorkspaceRpcWaitError();
    if (method === "workspace.session.receipt") return { ...params, state: "unknown", runId: null, reason: null };
    return {};
  } };
  const model = new WorkspaceDevModel(rpc, () => `nonce-${++serial}`);
  return { model, calls, rpc, ready: () => model.selectWorkspace("A") };
}

test("question cards show the saved question and escaped options in all three languages", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), html = render(h(WorkspaceUserQuestion, { conversation, t, disabled: false, supported: true, onAnswer() {}, onRepair() {} }));
    for (const key of ["ws.question.title", "ws.question.saved", "ws.question.composerHint", "ws.question.noDefault"]) assert(html.includes(t(key)));
    assert.equal(html.includes("wsd-ask-form"), false); assert.equal(/<(textarea|input)\b/.test(html), false, "the card has no second text input");
    assert(html.includes("Which &lt;colleague&gt; &amp; item?")); assert(html.includes("Alpha &lt;script&gt;")); assert.equal(html.includes("<script>"), false);
    assert(html.includes('data-task-state="awaiting_user"'));
    assert.equal(render(h(WorkspaceTaskRecovery, { conversation, t, disabled: false, onContinue() {}, onRepair() {} })), "");
    for (const state of ["running", "draining", "awaiting_user"]) {
      const pending = { ...conversation, state, taskState: "running" };
      assert.equal(workspaceConversationReplying(pending), false);
      assert.equal(render(h(WorkspaceTaskActivity, { conversation: pending, name: "Hara", t })), "");
    }
  }
});

test("zero options clearly request free text in all three languages without a selection group", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), pending = { ...conversation, pendingQuestion: { ...q, options: [], reason: "explicit" } };
    const html = render(h(WorkspaceUserQuestion, { conversation: pending, t, disabled: false, supported: true, onAnswer() {}, onRepair() {}, onTypeAnswer() {} }));
    assert(html.includes(t("ws.question.freeTextHint"))); assert.equal(html.includes(t("ws.question.composerHint")), false);
    assert(html.includes('data-answer-mode="free-text"')); assert.equal(html.includes('role="group"'), false);
    assert.equal(html.includes("wsd-ask-options"), false); assert.equal(/<(textarea|input)\b/.test(html), false);
  }
});

test("ordinary option rows require a separate submission, and Other uses the composer", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), raw = "Project: /known/video", other = t("ws.question.otherInput");
    const html = render(h(WorkspaceQuestionOptions, { id: q.id, options: [raw, other], t, disabled: false,
      onAnswer() { assert.fail("rendering cannot submit a choice"); }, onTypeAnswer() {} }));
    assert.match(html, /role="radiogroup"/);
    assert.equal((html.match(/role="radio"/g) ?? []).length, 1);
    assert.match(html, /data-question-action="submit" disabled/);
    assert.match(html, /data-question-action="type"/);
    assert.ok(html.includes(raw));
  }
});

test("unknown, draining, exhausted and old-runtime cards never enable an answer", () => {
  const t = makeT("en");
  for (const variant of [{ disabled: true }, { supported: false }, { conversation: { ...conversation, state: "draining" } },
    { conversation: { ...conversation, resumeAdmission: { allowed: false, reason: "run_tokens" } } }]) {
    const html = render(h(WorkspaceUserQuestion, { conversation, t, disabled: false, supported: true, onAnswer() {}, onRepair() {}, ...variant }));
    assert.equal((html.match(/<button[^>]*>/g) ?? []).every(button => button.includes("disabled")), true);
  }
});

test("answers bind the displayed question, scope and nonce, and leave an unrelated chat draft intact", async () => {
  const a = fixture(); await a.ready(); a.model.setDraft("Keep this separate draft");
  await a.model.answer(q.id, "Beta");
  const answer = a.calls.find(call => call.method === "workspace.session.answer");
  assert.deepEqual(answer.params, { workspaceId: "A", expectedGeneration: "gen-A", agentId: "main", message: "Beta", requestId: "nonce-1", questionId: q.id });
  assert.equal(a.model.getSnapshot().draft, "Keep this separate draft");
  assert.equal(a.calls.some(call => /session\.(send|resume)$/.test(call.method)), false);
});

test("inventory failure blocks new runs while preserving the existing question answer path", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("Keep this draft");
  const request = f.rpc.request;
  f.rpc.request = async (method, params) => {
    if (method === "workspace.runtime.listModels") throw new Error("fixture inventory failed");
    return request(method, params);
  };
  await assert.rejects(f.model.listRuntimeModels("pi"), /fixture inventory failed/);
  assert.equal(f.model.getSnapshot().runtimeBlocked, true);
  await f.model.answer(q.id, "Beta");
  assert.equal(f.calls.filter(row => row.method === "workspace.session.answer").length, 1);
  assert.equal(f.calls.some(row => /session\.(send|resume)$/.test(row.method)), false);
  assert.equal(f.model.getSnapshot().draft, "Keep this draft");
});

test("ordinary send, empty answers, continue commands and stale questions never dispatch", async () => {
  const a = fixture(); await a.ready(); a.model.setDraft("Guess");
  await a.model.send(); await a.model.send(true); await a.model.answer(q.id, " "); await a.model.answer(q.id, "/continue");
  await a.model.answer("old-question", "Beta"); await a.model.selectWorkspace("B"); await a.model.answer(q.id, "Beta");
  assert.equal(a.calls.some(call => /session\.(send|resume|answer)$/.test(call.method)), false);
});

test("a missing capability or exhausted original budget never falls back to a new task", async () => {
  for (const options of [{ supported: false }, { budget: false }]) {
    const a = fixture(options); await a.ready(); await a.model.answer(q.id, "Beta");
    assert.equal(a.calls.some(call => /session\.(send|resume|answer)$/.test(call.method)), false);
    assert(a.model.getSnapshot().error);
  }
});

test("a timed-out answer is checked with its original receipt, never automatically resent", async () => {
  const a = fixture({ unknown: true }); await a.ready(); await a.model.answer(q.id, "Beta");
  assert.equal(a.model.getSnapshot().pendingUnknown, true);
  await a.model.verifyPending(); await a.model.answer(q.id, "Beta");
  assert.equal(a.calls.filter(call => call.method === "workspace.session.answer").length, 1);
  const receipts = a.calls.filter(call => call.method === "workspace.session.receipt");
  assert(receipts.length >= 1);
  for (const receipt of receipts) assert.deepEqual(receipt.params,
    { workspaceId: "A", expectedGeneration: "gen-A", agentId: "main", requestId: "nonce-1" });
  assert.equal(a.calls.some(call => /session\.(send|resume)$/.test(call.method)), false);
});


test("a local channel renders the same scoped question card and disables it when disconnected", () => {
  const t = makeT("en"), channel = { workspaceId: "A", resourceGeneration: "g-A", channel: { id: "channel", name: "Synthetic", memberIds: ["colleague"] }, revision: 1,
    state: "completed", messages: [], turns: [], approvals: [], questions: [{ agentId: "colleague", displayName: "Alpha", conversation }] };
  const props = { view: { channel, pending: null, historyAnchor: null }, colleagues: [], t, retry() {}, transcript() { return null; }, approval() { return null; },
    model: { setHistoryAnchor() {}, supportsUserQuestions: () => true, answer() {} }, onRepair() {} };
  const html = render(h(LocalChannelThread, props));
  assert(html.includes('data-question-agent="colleague"')); assert(html.includes("Which &lt;colleague&gt; &amp; item?"));
  const disconnected = render(h(LocalChannelThread, { ...props, disabled: true }));
  assert.equal((disconnected.match(/<button[^>]*>/g) ?? []).every(button => button.includes("disabled")), true);
});


test("a hard budget limit leaves the explicit keep-paused action available", () => {
  const t = makeT("en"), html = render(h(WorkspaceUserQuestion, { conversation: { ...conversation, resumeAdmission: { allowed: false, reason: "run_tokens" } },
    t, disabled: false, supported: true, onAnswer() {}, onRepair() {}, onPause() {} }));
  const pause = html.match(/<button[^>]*data-question-action="pause"[^>]*>/)?.[0];
  assert(pause); assert.equal(pause.includes("disabled"), false); assert(html.includes(t("ws.question.pause")));
});

test("keeping a question paused sends only its scoped state operation, never a model command", async () => {
  const a = fixture({ budget: false }); await a.ready(); await a.model.pauseQuestion(q.id);
  const pause = a.calls.find(call => call.method === "workspace.session.pause-question");
  assert.deepEqual(pause.params, { workspaceId: "A", expectedGeneration: "gen-A", agentId: "main", questionId: q.id });
  assert.equal(a.calls.some(call => /session\.(send|resume|answer)$/.test(call.method)), false);
});


test("a late pause reply cannot clear another Workspace's in-flight message", async () => {
  const a = fixture(); await a.ready();
  let finishPause, finishSend;
  const paused = new Promise(resolve => { finishPause = resolve; }), sent = new Promise(resolve => { finishSend = resolve; });
  const request = a.rpc.request;
  a.rpc.request = async (method, params) => {
    if (method === "workspace.session.pause-question") return paused;
    if (method === "workspace.session.send") return sent;
    return request(method, params);
  };
  const pendingPause = a.model.pauseQuestion(q.id);
  await a.model.selectWorkspace("B"); a.model.setDraft("New work in B"); const pendingSend = a.model.send();
  assert.equal(a.model.getSnapshot().sending, true);
  finishPause({ state: "paused" }); await pendingPause;
  assert.equal(a.model.getSnapshot().workspace.workspaceId, "B"); assert.equal(a.model.getSnapshot().sending, true);
  finishSend({}); await pendingSend;
});

test("a pending pause remains busy after leaving and returning to the same Workspace", async () => {
  const a = fixture(); await a.ready(); let finishPause;
  const wait = new Promise(resolve => { finishPause = resolve; }), request = a.rpc.request;
  a.rpc.request = (method, params) => method === "workspace.session.pause-question" ? wait : request(method, params);
  const pending = a.model.pauseQuestion(q.id);
  try {
    await a.model.selectWorkspace("B"); await a.model.selectWorkspace("A");
    assert.equal(a.model.getSnapshot().sending, true, "refresh must retain the scoped in-flight pause");
    await a.model.answer(q.id, "Beta");
    assert.equal(a.calls.some(call => call.method === "workspace.session.answer"), false);
  } finally { finishPause({ state: "paused" }); await pending; }
  assert.equal(a.model.getSnapshot().sending, false);
});

test("the pending question reads as one layered answer card, not a resume dialog", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), stepped = { ...conversation, pendingQuestion: { ...q, step: "apply the retained user decision" } };
    const html = render(h(WorkspaceUserQuestion, { conversation: stepped, t, disabled: false, supported: true, onAnswer() {}, onRepair() {} }));
    assert.equal(html.includes("wsd-resume"), false); assert(html.includes("wsd-ask"));
    const head = html.indexOf("wsd-ask-head"), body = html.indexOf("wsd-user-question-text"), foot = html.indexOf("wsd-ask-foot");
    assert(head >= 0 && head < body && body < foot);
    assert(html.includes(`id="question-${q.id}"`) && /<p id="question-question-1" class="wsd-user-question-text">/.test(html));
    assert.equal((html.match(/<textarea/g) ?? []).length, 0);
    assert.equal(/补充|補充|needs your input/.test(t("ws.question.title")), false);
  }
});

test("legacy checkpoint labels stay hidden on lookup and tool-problem cards in every locale", () => {
  const steps = ["apply the retained user decision", "Rename the coding colleague"];
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale);
    for (const reason of ["lookup_missing", "tool_problem"]) {
      for (const step of steps) {
        const html = render(h(WorkspaceUserQuestion, {
          conversation: { ...conversation, pendingQuestion: { ...q, reason, step } },
          t, disabled: false, supported: true, onAnswer() {}, onRepair() {},
        }));
        assert.doesNotMatch(html, /wsd-ask-step|当前卡点|目前卡點|Saved step:|按你已确认的决定继续|按你已確認的決定繼續|Apply your confirmed decision/);
        assert.equal(html.includes(step), false);
        assert.ok(html.includes(t(`ws.question.reason.${reason}`)));
        assert.ok(html.includes("Which &lt;colleague&gt; &amp; item?"));
        assert.ok(html.includes("Alpha &lt;script&gt;"));
      }
    }
  }
});

test("chat keeps one composer and shows the pending question in the message stream", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/WorkspaceLocalDev.tsx", import.meta.url), "utf8");
  const thread = source.indexOf('<div className="hs-col wsd-thread">'), card = source.indexOf("{questionSlots}", thread), end = source.indexOf("<div ref={end} />", thread);
  assert(thread >= 0 && thread < card && card < end, "the interaction slots render at the end of the thread");
  assert.match(source, /const questionSlots = useInteractionSlots[\s\S]*?<WorkspaceUserQuestion/);
  assert.equal(source.includes('placement="composer"'), false);
  assert.equal(source.includes("workspace.conversation.pendingQuestion ? <footer"), false, "the composer slot is never replaced");
  assert(/question \? model\.answerDraft\(question\.id\) : model\.send\(\)/.test(source), "a pending question takes the composer draft as its answer");
});

test("the composer draft answers the pending question once and clears; /continue never counts as an answer", async () => {
  const a = fixture(); await a.ready(); a.model.setDraft("/continue"); await a.model.answerDraft();
  assert.equal(a.calls.some(call => call.method === "workspace.session.answer"), false);
  a.model.setDraft("  Beta  "); await a.model.answerDraft();
  const sent = a.calls.filter(call => call.method === "workspace.session.answer");
  assert.equal(sent.length, 1); assert.equal(sent[0].params.questionId, q.id); assert.equal(sent[0].params.message, "Beta");
  assert.equal(a.model.getSnapshot().draft, "");
});

test("Core's built-in English question template is shown in the viewer's Chinese", () => {
  const en = "Two lookups did not identify the target. Which colleague or item do you mean? Please provide its name, former name or location.";
  const t = makeT("zh-Hans"), html = render(h(WorkspaceUserQuestion, { conversation: { ...conversation, pendingQuestion: { ...q, question: en } }, t, disabled: false, supported: true, onAnswer() {}, onRepair() {} }));
  assert.equal(html.includes("Two lookups"), false); assert(html.includes(t("ws.question.template.lookup_missing")));
});

// Unified Core interaction (workspace.interaction.v2): async asks never replace or lock the composer.
const asyncAsk = { requestId: "async-1", kind: "ask_user_question", delivery: "async",
  questions: [{ question: "Which <format> for the report?", header: "Report format", options: ["PDF", "Markdown"] }],
  metadata: { reason: "explicit", taskId: "task-1", runId: "run-1" } };
const syncAsk = { ...asyncAsk, requestId: q.id, delivery: "sync" };
const permission = { requestId: "approval-1", kind: "permission", delivery: "sync", action: "agent_create", summary: "agent_create: Alpha", metadata: { runId: "run-1" } };
function asyncFixture({ v2 = true } = {}) {
  const calls = [];
  const running = { state: "running", taskState: "running", sessionId: "A-main", revision: 1, taskId: "task-1", runId: "run-1", objective: "Synthetic", history: [], pastTaskCount: 0,
    usage: { modelCalls: 1, inputTokens: 10, outputTokens: 5 }, runUsage: { modelCalls: 1, inputTokens: 10, outputTokens: 5 }, completion: null,
    pendingQuestion: null, pendingInteractions: [permission, asyncAsk], resumeAdmission: { allowed: true, reason: null } };
  const rpc = { supportsCapability: capability => capability === "workspace.user-interaction.v1" || (v2 && capability === "workspace.interaction.v2"),
    async request(method, params) {
      calls.push({ method, params });
      if (method === "workspace.list") return { revision: 1, activeWorkspaceId: "A", syntheticOnly: true, workspaces: [{ workspaceId: "A", label: "A", role: "owner", active: true }] };
      if (["workspace.select", "workspace.snapshot", "workspace.agent.select"].includes(method)) return { workspaceId: "A", resourceGeneration: "gen-A", label: "A", selectedAgentId: "main", syntheticOnly: true,
        agents: [{ agentId: "main", kind: "main", state: "active", identity: { displayName: "Hara" }, runtime: { id: "pi", available: true } }],
        connections: { revision: 1, defaultConnectionId: "synthetic", connections: [] }, approvals: [], conversation: running };
      return { accepted: true };
    } };
  const model = new WorkspaceDevModel(rpc, () => "nonce");
  return { model, calls, ready: () => model.selectWorkspace("A") };
}

test("only async ask_user_question interactions are treated as non-blocking cards", () => {
  assert.deepEqual(workspaceAsyncAsks({ pendingInteractions: [permission, syncAsk, asyncAsk] }).map(row => row.requestId), ["async-1"]);
  assert.deepEqual(workspaceAsyncAsks({}), [], "an older Core without pendingInteractions shows no async cards");
  assert.deepEqual(workspaceAsyncAsks(null), []);
});

test("async cards render escaped question and options without a second answer field", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), html = render(h(WorkspaceAsyncQuestions, { asks: [asyncAsk], t, disabled: false, onAnswer() {} }));
    assert(html.includes('data-delivery="async"')); assert(html.includes("Which &lt;format&gt; for the report?")); assert(html.includes("Report format"));
    assert(html.includes(t("ws.question.async.note"))); assert.equal((html.match(/<textarea/g) ?? []).length, 0, "the composer textarea is never duplicated");
    assert.equal(html.includes('data-task-state="awaiting_user"'), false, "async does not mark the task as awaiting the user");
  }
  assert.equal(render(h(WorkspaceAsyncQuestions, { asks: [], t: makeT("en"), disabled: false, onAnswer() {} })), "");
  const off = render(h(WorkspaceAsyncQuestions, { asks: [asyncAsk], t: makeT("en"), disabled: true, onAnswer() {} }));
  assert.equal((off.match(/<button[^>]*>/g) ?? []).every(button => button.includes("disabled")), true);
});

test("async answers send only the scoped async state write, never a session message or resume", async () => {
  const a = asyncFixture(); await a.ready(); a.model.setDraft("Unrelated draft");
  await a.model.answerAsync("async-1", "  PDF  ");
  const sent = a.calls.filter(call => call.method === "workspace.session.answer-async");
  assert.deepEqual(sent.map(call => call.params), [{ workspaceId: "A", expectedGeneration: "gen-A", agentId: "main", questionId: "async-1", message: "PDF" }]);
  assert.equal(a.model.getSnapshot().draft, "Unrelated draft");
  await a.model.answerAsync("stale", "PDF"); await a.model.answerAsync("async-1", " "); await a.model.answerAsync("async-1", "/continue");
  assert.equal(a.calls.filter(call => call.method === "workspace.session.answer-async").length, 1);
  assert.equal(a.calls.some(call => /session\.(send|resume|answer)$/.test(call.method)), false);
  const old = asyncFixture({ v2: false }); await old.ready(); await old.model.answerAsync("async-1", "PDF");
  assert.equal(old.calls.some(call => call.method === "workspace.session.answer-async"), false, "an older Core without the v2 capability is never sent the new method");
});

test("the sync card shows a model header and the rename-target intent instead of the generic reason", () => {
  const t = makeT("zh-Hans"), renamed = { ...conversation, pendingQuestion: { ...q, reason: "lookup_ambiguous", intent: "rename_target", header: "改名确认" } };
  const html = render(h(WorkspaceUserQuestion, { conversation: renamed, t, disabled: false, supported: true, onAnswer() {}, onRepair() {} }));
  assert(html.includes("改名确认")); assert(html.includes(t("ws.question.intent.rename_target")));
  assert.equal(html.includes(t("ws.question.reason.lookup_ambiguous")), false);
});

test("async cards sit inside the normal composer footer above the textarea", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/WorkspaceLocalDev.tsx", import.meta.url), "utf8");
  const asyncCards = source.indexOf("<WorkspaceAsyncQuestions"), composer = source.indexOf('<div className="hs-field wsd-composer"><textarea');
  assert(asyncCards >= 0 && asyncCards < composer, "async cards render in the composer footer, above the still-enabled textarea");
});


test("the high loop-safety checkpoint renders explicit Continue and Stop without a near-budget warning", () => {
  const copy = "Execution reached the runaway-loop safety checkpoint. Progress is saved. Check whether it is advancing, then choose Continue or Stop.";
  for (const language of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(language), question = { ...q, reason: "runaway_guard", question: copy, options: ["Continue", "Stop"] };
    const html = render(h(WorkspaceUserQuestion, { conversation: { ...conversation, pendingQuestion: question }, t, disabled: false, supported: true, onAnswer() {}, onRepair() {} }));
    assert(html.includes(t("ws.question.reason.runaway_guard"))); assert(html.includes(t("ws.question.template.runaway_guard")));
    assert(html.includes(`>${t("ws.question.guardContinue")}</button>`));
    assert(html.includes(`>${t("ws.question.guardStop")}</button>`));
    assert.equal(html.includes(t("ws.question.reason.budget_warning")), false);
  }
});


test("host question keys follow reason after a locale switch; explicit model questions stay verbatim", () => {
  for (const locale of ["en", "zh-Hans"]) {
    const t = makeT(locale), fixed = { ...conversation, pendingQuestion: { ...q, reason: "tool_problem", messageKey: "core.question.tool_problem", question: "Stored in the old interface language" } };
    const html = render(h(WorkspaceUserQuestion, { conversation: fixed, t, disabled: false, supported: true, onAnswer() {}, onRepair() {} }));
    assert(html.includes(t("ws.question.template.tool_problem"))); assert(!html.includes("Stored in the old interface language"));
    const custom = render(h(WorkspaceUserQuestion, { conversation, t, disabled: false, supported: true, onAnswer() {}, onRepair() {} }));
    assert(custom.includes("Which &lt;colleague&gt; &amp; item?"));
  }
});


test("generic RPC failures have localized copy and escaped technical details collapsed by default", () => {
  for (const locale of ["en", "zh-Hans"]) {
    const html = render(h(WorkspaceRpcErrorNotice, { value: "core.error.request_failed", technicalDetail: "safe <img onerror=bad>", locale, t: makeT(locale), className: "fixture" }));
    assert(html.includes(locale === "en" ? "The operation failed." : "操作失败。"));
    assert(html.includes("<details>")); assert(!/<details[^>]*\bopen/.test(html)); assert(html.includes("&lt;img onerror=bad&gt;")); assert(!html.includes("<img"));
  }
});

test("roster details supplement exact legacy labels; untrusted or ambiguous recommendations never reorder", () => {
  const options = ["Alpha", "Beta"];
  const good = { label: "Beta", note: "Active colleague", recommended: true, source: "workspace_roster" };
  assert.deepEqual(questionOptionRows(options, [good]).map(row => row.label), ["Beta", "Alpha"]);
  assert.deepEqual(questionOptionRows(options, [{...good, source: "model"}]).map(row => row.note), [undefined, undefined]);
  assert.deepEqual(questionOptionRows(options, [good, {...good, label: "Alpha"}]).map(row => row.recommended), [false, false]);
  assert.equal(questionOptionRows(options, [{...good, note: "/Users/private/key"}])[0].note, undefined);
  const markup = render(h(WorkspaceUserQuestion, { conversation: {...conversation, pendingQuestion: {...q, options, optionDetails:[good]}},
    supported: true, disabled: false, t: makeT("en"), onAnswer() {}, onRepair() {}, lifecycle: true }));
  assert.match(markup, /role="radio" aria-checked="true"[^>]*>.*Beta.*Recommended/);
  assert.ok(markup.indexOf("Beta") < markup.indexOf("Alpha"));
});

test("closed receipts expose only scoped terminal copy and no controls", () => {
  const approval = { kind: "permission", requestId: "p", runId: "run", agentId: "other", requestedAt: "2026-12-01T10:00:00.000Z",
    expiresAt: "2026-12-02T10:00:00.000Z", endedAt: "2026-12-02T10:00:01.000Z", outcome: "expired" };
  const question = { kind: "ask_user_question", requestId: "q", runId: "run", taskId: "task", agentId: "here", outcome: "run_ended" };
  assert.deepEqual(closedInteractions([approval, question], ["here"]), [question]);
  assert.equal(closedInteractions([{...approval, endedAt: "2026-02-30T10:00:01.000Z"}]).length, 0);
  for (const row of closedInteractions([approval, question])) {
    const html = render(h(WorkspaceClosedInteraction, { row, t: makeT("en") }));
    assert.match(html, /role="status"/);
    assert.doesNotMatch(html, /<button/);
  }
});

test("audited blocked actions show local time only when Core supplies a valid failure timestamp", () => {
  const sample = { action: "read", cause: "transient", outcome: "failed", attempts: 2, lastAt: "2026-12-02T07:00:00.000Z" };
  const view = lastAt => render(h(WorkspaceToolFailureDetails, { details: workspaceQuestionDetails({ failures: [{ ...sample, lastAt }] }), t: makeT("en") }));
  assert.match(view(sample.lastAt), /Last failure.*<time/);
  assert.doesNotMatch(view("unverified"), /Last failure|<time/);
});

test("a rebuilt model can answer the same question; a terminal receipt fences both answer entry points", async () => {
  const first = fixture({ interactionLifecycle: true });
  await first.ready();
  assert.equal(first.model.getSnapshot().workspace.conversation.pendingQuestion.id, q.id);
  const restarted = fixture({ interactionLifecycle: true });
  await restarted.ready();
  restarted.model.setDraft("Answer after reconnect");
  await restarted.model.answerDraft();
  assert.deepEqual(restarted.calls.filter(call => call.method === "workspace.session.answer").map(call => [call.params.questionId, call.params.message]),
    [[q.id, "Answer after reconnect"]]);

  const terminal = fixture({ interactionLifecycle: true, closed: [{ kind: "ask_user_question", requestId: q.id,
    runId: q.runId, taskId: q.taskId, outcome: "aborted" }] });
  await terminal.ready();
  terminal.model.setDraft("Keep this draft");
  await terminal.model.answerDraft();
  await terminal.model.answer(q.id, "Stale option");
  assert.equal(terminal.model.getSnapshot().draft, "Keep this draft");
  assert.equal(terminal.model.getSnapshot().error, "ws.question.stale");
  assert.equal(terminal.calls.some(call => /session\.(answer|send|resume)$/.test(call.method)), false);
});

test("restored async questions without choices still expose the shared composer action", () => {
  const ask = { requestId: "async-free", questions: [{ question: "Add context", options: [] }], metadata: { reason: "explicit" } };
  const html = render(h(WorkspaceAsyncQuestions, { asks: [ask], t: makeT("en"), disabled: false, lifecycle: true,
    onTypeAnswer() {}, onAnswer() { assert.fail("opening a question cannot answer it"); } }));
  assert.match(html, /data-question-action="type">Type an answer/);
  assert.doesNotMatch(html, /radiogroup|<textarea/);
});

const ordinary = { ...q, reason: "explicit" };
const eligible = { kind: "ask_user_question", delivery: "sync", requestId: ordinary.id,
  metadata: { reason: ordinary.reason, runId: ordinary.runId, taskId: ordinary.taskId, canFollowUp: true } };
const withdrawn = { kind: "ask_user_question", outcome: "withdrawn", requestId: ordinary.id,
  runId: ordinary.runId, taskId: ordinary.taskId, afterMessageId: "follow-up-1", afterMessageAt: "2026-12-02T07:06:00.000Z" };

function followUpFixture(options = {}) {
  const f = fixture({ interactionLifecycle: true });
  const request = f.rpc.request;
  const capability = f.rpc.supportsCapability;
  let pendingQuestion = ordinary, pendingInteractions = [eligible], terminal = [];
  f.rpc.supportsCapability = name => name === QUESTION_WITHDRAWAL_CAPABILITY ? !options.oldCore : capability(name);
  f.rpc.request = async (method, params) => {
    if (method === "workspace.session.follow-up-question") {
      f.calls.push({ method, params });
      if (options.unknown) throw new WorkspaceRpcWaitError();
      return { runId: ordinary.runId, duplicate: false };
    }
    if (method === "workspace.session.receipt" && options.unknown) {
      f.calls.push({ method, params });
      return { ...params, resourceGeneration: params.expectedGeneration, state: "accepted", runId: ordinary.runId,
        reason: options.receiptReason ?? "question_follow_up" };
    }
    const result = await request(method, params);
    if (result?.conversation && params.workspaceId === "A") {
      Object.assign(result.conversation, { pendingQuestion, pendingInteractions, closedInteractions: terminal });
    }
    return result;
  };
  return { ...f, change(question, rows, closed = []) { pendingQuestion = question; pendingInteractions = rows; terminal = closed; } };
}

test("explicit follow-up is one same-run RPC with a new message nonce; ordinary answer stays on answer RPC", async () => {
  const f = followUpFixture();
  await f.ready();
  f.model.setDraft("I already provided this information");
  await f.model.followUpQuestionFromDraft(ordinary.id);
  const writes = f.calls.filter(row => row.method.startsWith("workspace.session."));
  assert.deepEqual(writes, [{ method: "workspace.session.follow-up-question", params: {
    workspaceId: "A", expectedGeneration: "gen-A", agentId: "main", questionId: ordinary.id, requestId: "nonce-1",
    message: "I already provided this information",
  } }]);
  assert.equal(f.model.getSnapshot().draft, "");
  assert.equal(f.model.getSnapshot().workspace.conversation.pendingQuestion.id, ordinary.id, "ACK does not locally withdraw");
  f.model.setDraft("An ordinary answer");
  await f.model.answerDraft(ordinary.id);
  assert.deepEqual(f.calls.filter(row => row.method === "workspace.session.answer").map(row => row.params.questionId), [ordinary.id]);
});

test("follow-up is never replayed when ACK is unknown; only the same-run follow-up receipt settles it", async () => {
  for (const receiptReason of ["question_follow_up", "connection_switched"]) {
    const f = followUpFixture({ unknown: true, receiptReason });
    await f.ready();
    f.model.setDraft("Keep one durable message");
    await f.model.followUpQuestionFromDraft(ordinary.id);
    if (receiptReason !== "question_follow_up") await f.model.followUpQuestionFromDraft(ordinary.id);
    assert.equal(f.calls.filter(row => row.method === "workspace.session.follow-up-question").length, 1);
    const receipt = f.calls.find(row => row.method === "workspace.session.receipt");
    assert.equal(receipt.params.requestId, "nonce-1");
    assert.equal(f.model.getSnapshot().pendingUnknown, receiptReason !== "question_follow_up");
    assert.equal(f.model.getSnapshot().draft, receiptReason === "question_follow_up" ? "" : "Keep one durable message");
  }
});

test("follow-up rejects old capability, closed/stale scope, a different run and non-ordinary asks", async () => {
  for (const variant of [
    { options: { oldCore: true } }, { questionId: "different-question" },
    { rows: [{ ...eligible, metadata: { ...eligible.metadata, runId: "different-run" } }] },
    { rows: [{ ...eligible, metadata: { ...eligible.metadata, canFollowUp: "true" } }] },
    { question: { ...ordinary, reason: "budget_warning" }, rows: [{ ...eligible, metadata: { ...eligible.metadata, reason: "budget_warning" } }] },
    { question: { ...ordinary, reason: "tool_problem" } }, { closed: [withdrawn] },
  ]) {
    const f = followUpFixture(variant.options);
    f.change(variant.question ?? ordinary, variant.rows ?? [eligible], variant.closed);
    await f.ready();
    f.model.setDraft("Retain the draft");
    await f.model.followUpQuestionFromDraft(variant.questionId ?? ordinary.id);
    assert.equal(f.calls.some(row => row.method.startsWith("workspace.session.")), false);
    assert.equal(f.model.getSnapshot().draft, "Retain the draft");
  }
});

test("withdrawn receipt replaces the question with one localized read-only line, only in private chat", () => {
  assert.deepEqual(closedInteractions([withdrawn]), []);
  assert.deepEqual(closedInteractions([{ ...withdrawn, agentId: "main" }], ["main"], true), []);
  assert.deepEqual(closedInteractions([
    { ...withdrawn, afterMessageId: ordinary.id }, { ...withdrawn, afterMessageAt: "2026-02-30T07:06:00.000Z" },
    { ...withdrawn, kind: "permission" },
  ], undefined, true), []);
  const [row] = closedInteractions([withdrawn], undefined, true);
  assert.equal(row.requestId, ordinary.id);
  const value = { ...conversation, ...ordinary, runId: ordinary.runId, pendingQuestion: ordinary, pendingInteractions: [eligible] };
  assert.equal(canFollowUpQuestion(value, ordinary.id), true);
  assert.equal(canFollowUpQuestion({ ...value, closedInteractions: [withdrawn] }, ordinary.id), false);
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale);
    const html = render(h(WorkspaceClosedInteraction, { row, t, locale }));
    assert.ok(html.includes(t("ws.interaction.questionWithdrawn", { time: localInteractionClock(withdrawn.afterMessageAt, locale) })));
    assert.equal((html.match(/<p\b/g) ?? []).length, 1);
    assert.doesNotMatch(html, /<button|follow-up-1/);
  }
});


test("historical terminal questions are retained for stale checks, not displayed at a new run", () => {
  const old={kind:"ask_user_question",requestId:"old-q",runId:"old-run",taskId:"old-task",outcome:"run_ended"};
  const now={kind:"ask_user_question",requestId:"now-q",runId:"new-run",taskId:"new-task",outcome:"aborted"};
  const rows=closedInteractions([old, now]);
  assert.deepEqual(rows,[old,now]);
  assert.deepEqual(currentRunClosedInteractions(rows,"new-run"),[now]);
  assert.deepEqual(currentRunClosedInteractions(rows,null),[]);
  assert.ok(rows.some(row=>row.requestId==="old-q"));
});


test("mounted interaction slots close only cards actually committed in the same run", async t => {
  let JSDOM;
  try { JSDOM = (process.env.HARA_TEST_JSDOM_PATH ? require(process.env.HARA_TEST_JSDOM_PATH) : require("jsdom")).JSDOM; }
  catch { t.skip("set HARA_TEST_JSDOM_PATH for the real mounted React check"); return; }
  const dom = new JSDOM("<!doctype html><div id='root'></div>");
  const saved = Object.fromEntries(["window","document","IS_REACT_ACT_ENVIRONMENT"].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const {act}=require("react"), {createRoot}=require("react-dom/client");
  const root=createRoot(dom.window.document.getElementById("root"));
  function Slots({scope,live,closed}) {
    const rows=[...closed.map(id=>h("p",{key:id,"data-closed":id},id+" closed")), ...live.map(id=>h("p",{key:id,"data-live":id},id+" live"))];
    return h("section",null,...useInteractionSlots(scope,rows,new Set(closed)));
  }
  async function show(scope,live,closed) {
    await act(async()=>{root.render(h(Slots,{scope,live,closed}));});
    return [...document.querySelectorAll("[data-closed]")].map(e=>e.dataset.closed);
  }
  try {
    assert.deepEqual(await show("same-session:run-1",[],["never-mounted"]),[]);
    assert.deepEqual(await show("same-session:run-1",["question"],[]),[]);
    assert.equal(document.querySelector("[data-live]").dataset.live,"question");
    assert.deepEqual(await show("same-session:run-1",[],["never-mounted","question"]),["question"]);
    assert.deepEqual(await show("same-session:run-2",[],["question"]),[]);
    assert.deepEqual(await show("other-session:run-2",[],["question"]),[]);
  } finally {
    await act(async()=>root.unmount());
    dom.window.close();
    for(const [key,desc] of Object.entries(saved)) {if(desc)Object.defineProperty(globalThis,key,desc);else delete globalThis[key];}
  }
});
