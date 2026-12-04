import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { makeT } from "../src/i18n.ts";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { LIVE_TRACE_CAPABILITY, LIVE_TRACE_PLAN_CAPABILITY, REASONING_SUMMARY_CAPABILITY, checkedWork, latestReasoningSentence, matchesLiveTrace, parseWorkspaceLiveTrace, traceRows } from "../src/workspace-live-trace.ts";

const id = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const scope = { workspaceId: `ws_${id(1)}`, resourceGeneration: id(2), agentId: `ag_${id(3)}`, sessionId: id(4), runId: id(5) };
const starts = (seq, call, toolName = "read_file", targetLabel = "notes.md") => ({ seq, call, toolName, targetLabel,
  kind: "tool_call", phase: "start", offsetMs: seq * 10, source: "host", durationMs: null, outcome: null, errorKind: null });
const ends = (seq, start, errorKind = null, outcome = errorKind ? "error" : "completed") => ({
  ...start, seq, phase: "end", offsetMs: seq * 10, durationMs: seq * 10 - start.offsetMs, outcome, errorKind,
});
const report = (events = [], state = "running") => {
  const durationMs = state === "running" || state === "incomplete" ? null : 200;
  return { ...scope, historyStart: 0, schemaVersion: 1, attemptId: id(6), runtime: {
    id: "pi", loginSource: "isolated", version: null, model: null, effort: null,
  }, state, errorKind: null, events: durationMs === null ? events : [...events, {
    seq: 20, kind: "complete", phase: "mark", offsetMs: durationMs, durationMs, call: null, toolName: null,
    source: "host", outcome: state === "completed" ? "completed" : state === "cancelled" ? "cancelled" : "error", errorKind: null,
  }], durationMs, droppedEvents: 0 };
};
const frame = (overrides = {}) => {
  const span = starts(1, 1);
  return { report: report([span]), elapsedMs: 65_000, waitingFor: null, delivery: "live", steps: 1, phase: "tool",
    active: [{ seq: span.seq, kind: span.kind, call: span.call, toolName: span.toolName, targetLabel: span.targetLabel,
      startedMs: span.offsetMs, lastActivityMs: 200, quietAfterMs: 60_000, quiet: true }], ...overrides };
};

test("live trace accepts scoped metadata, masks quiet while waiting and rejects buffered pseudo-steps", () => {
  const trace = parseWorkspaceLiveTrace(frame());
  assert.equal(trace.active[0].targetLabel, "notes.md");
  assert.equal(trace.active[0].quiet, true);
  assert.equal(matchesLiveTrace(trace, { ...scope, history: [{ role: "user" }] }), true);
  for (const key of Object.keys(scope)) assert.equal(matchesLiveTrace(trace, { ...scope, [key]: "another", history: [{ role: "user" }] }), false);
  assert.equal(matchesLiveTrace(trace, { ...scope, history: [{ role: "assistant" }] }), false);
  assert.equal(parseWorkspaceLiveTrace(frame({ waitingFor: "permission", phase: "waiting" })).active[0].quiet, false);
  assert.equal(parseWorkspaceLiveTrace(frame({ delivery: "buffered" })), null);
  assert.ok(parseWorkspaceLiveTrace(frame({ delivery: "buffered", steps: 0, report: report(), phase: "working", active: [] })));
});

test("unsafe paths and active labels outside the trusted report cannot appear", () => {
  assert.equal(parseWorkspaceLiveTrace(frame({ report: report([starts(1, 1, "read_file", "/home/secret")]) })), null);
  const changed = frame();
  changed.active[0].targetLabel = "different.md";
  assert.equal(parseWorkspaceLiveTrace(changed), null);
  const raw = frame();
  raw.stdout = "SECRET-RAW";
  raw.active[0].output = "SECRET-TOOL";
  assert.doesNotMatch(JSON.stringify(parseWorkspaceLiveTrace(raw)), /SECRET-/);
});

test("only negotiated Pi or Codex public summary DTOs survive and Unicode bounds apply", () => {
  const summary = { text: "First sentence. 最後一句。", truncated: true };
  assert.equal(parseWorkspaceLiveTrace(frame({ reasoningSummary: summary })).reasoningSummary, undefined);
  assert.deepEqual(parseWorkspaceLiveTrace(frame({ reasoningSummary: summary }), true).reasoningSummary, summary);
  assert.equal(latestReasoningSentence(summary.text), "最後一句。");
  assert.equal(latestReasoningSentence("Line one.\nLatest line"), "Latest line");
  assert.equal(parseWorkspaceLiveTrace(frame({ reasoningSummary: { text: "🍂".repeat(2000), truncated: false } }), true).reasoningSummary.text.length, 4000);
  for (const bad of [{ ...summary, rawReasoning: "PRIVATE" }, { ...summary, text: "🍂".repeat(2001) },
    { ...summary, text: "a\x00" }, { ...summary, truncated: "true" }]) {
    assert.equal(parseWorkspaceLiveTrace(frame({ reasoningSummary: bad }), true).reasoningSummary, undefined);
  }
  const unsupported = frame({ reasoningSummary: summary });
  unsupported.report.runtime.id = "hara";
  assert.equal(parseWorkspaceLiveTrace(unsupported, true).reasoningSummary, undefined);
  assert.equal(parseWorkspaceLiveTrace({ ...frame(), report: { ...report(), reasoningSummary: summary } }, true), null);
});

const kimiFrame = (plan, changes = {}) => {
  const value = frame({ plan, ...changes });
  value.report.runtime.id = "kimi";
  return value;
};

test("Kimi plan is negotiated, closed, limited by Unicode code points, and absent at terminal", () => {
  const plan = { entries: [{ text: "🍁".repeat(2000), status: "in_progress" }, { text: "", status: "pending" }], truncated: true };
  assert.equal(parseWorkspaceLiveTrace(kimiFrame(plan)).plan, undefined);
  assert.equal(parseWorkspaceLiveTrace(frame({ plan }), false, true).plan, undefined);
  assert.deepEqual(parseWorkspaceLiveTrace(kimiFrame(plan), false, true).plan, plan);
  for (const bad of [{ ...plan, priority: "high" }, { ...plan, entries: [] },
    { ...plan, entries: [{ text: "x", status: "in_progress", priority: "high" }] },
    { ...plan, entries: [{ text: "🍁".repeat(2001), status: "in_progress" }] },
    { ...plan, entries: [{ text: "x\u202E", status: "pending" }] },
    { ...plan, entries: [{ text: "x", status: "unknown" }] },
    { ...plan, entries: Array(33).fill({ text: "", status: "pending" }) },
  ]) assert.equal(parseWorkspaceLiveTrace(kimiFrame(bad), false, true).plan, undefined);
  assert.equal(parseWorkspaceLiveTrace(kimiFrame(plan, {
    report: report([], "completed"), active: [], phase: "settled",
  }), false, true).plan, undefined);
});

test("plan frames replace the whole view-local list; empty, terminal or a view change clears it", async () => {
  const first = { entries: [{ text: "FIRST_PLAN", status: "in_progress" }, { text: "next", status: "pending" }], truncated: false };
  const revision = { entries: [{ text: "CURRENT_PLAN", status: "completed" }], truncated: false };
  const terminal = kimiFrame(revision, { report: report([], "completed"), active: [], phase: "settled", elapsedMs: 65_100 });
  const agent = { agentId: scope.agentId, kind: "main", state: "active", identity: { displayName: "Fixture" },
    runtime: { id: "kimi", label: "Kimi", available: true } };
  let notify, running = false;
  const rpc = {
    supportsCapability: key => [LIVE_TRACE_CAPABILITY, LIVE_TRACE_PLAN_CAPABILITY].includes(key),
    setLiveTraceListener: listener => { notify = listener; },
    async request(method) {
      if (method === "workspace.list") return { revision: 1, syntheticOnly: true, workspaces: [{ workspaceId: scope.workspaceId, active: true }] };
      if (method === "workspace.session.send") { running = true; return { runId: scope.runId }; }
      return { ...scope, syntheticOnly: true, selectedAgentId: scope.agentId, agents: [agent], approvals: [],
        connections: { defaultConnectionId: "fixture", connections: [] },
        conversation: { ...scope, revision: 1, state: running ? "running" : "completed", runId: running ? scope.runId : null,
          history: running ? [{ role: "user", content: "fixture" }] : [], liveTrace: running ? kimiFrame(first) : undefined } };
    },
  };
  const model = new WorkspaceDevModel(rpc, () => id(7));
  await model.selectWorkspace(scope.workspaceId);
  model.setDraft("fixture");
  await model.send();
  assert.deepEqual(model.getLiveTraceSnapshot().plan, first);
  assert.doesNotMatch(JSON.stringify(model.getSnapshot()), /FIRST_PLAN/);
  notify(kimiFrame(revision, { elapsedMs: 65_010 }));
  assert.deepEqual(model.getLiveTraceSnapshot().plan, revision);
  notify(kimiFrame({ entries: [], truncated: false }, { elapsedMs: 65_020 }));
  assert.equal(model.getLiveTraceSnapshot().plan, undefined);
  notify(kimiFrame(revision, { elapsedMs: 65_030 }));
  notify(terminal);
  assert.equal(model.getLiveTraceSnapshot().plan, undefined);
  await model.selectAgent(scope.agentId);
  notify(kimiFrame(first, { elapsedMs: 65_200 }));
  assert.equal(model.getLiveTraceSnapshot(), null);
});

test("tool attempts group in order, failed outcomes count, and retry and thinking do not count as steps", () => {
  const first = starts(1, 1), second = starts(3, 2, "read", "README.md"), third = starts(5, 3, "grep");
  const last = starts(8, 4, "write");
  const retry = { seq: 7, kind: "retry", phase: "mark", offsetMs: 70, durationMs: null,
    outcome: null, call: null, toolName: null, source: "host", errorKind: "runtime_network" };
  const result = traceRows(report([first, ends(2, first), second, ends(4, second), third, ends(6, third, "timeout"),
    retry, last, ends(9, last, null, "cancelled")], "cancelled"));
  assert.equal(result.steps, 4);
  assert.equal(result.failures, 1);
  assert.deepEqual(result.rows.map(row => [row.kind, row.action, row.target, row.count, row.outcome]), [
    ["tool", "read", "README.md", 2, "completed"], ["tool", "search", "notes.md", 1, "error"],
    ["retry", undefined, undefined, 1, undefined], ["tool", "write", "notes.md", 1, "cancelled"],
  ]);
});

test("snapshot and push require the accepted run in the original window selection epoch", async () => {
  let notify, running = false, acknowledged;
  const awaited = new Promise(resolve => { acknowledged = resolve; });
  const agent = { agentId: scope.agentId, kind: "main", state: "active", identity: { displayName: "Fixture" },
    runtime: { id: "pi", label: "Pi", available: true } };
  const other = { ...agent, agentId: `ag_${id(8)}`, kind: "colleague" };
  const snapshot = selectedAgentId => ({ ...scope, label: "Fixture", syntheticOnly: true, selectedAgentId, agents: [agent, other],
    connections: { defaultConnectionId: "fixture", connections: [] }, approvals: [],
    conversation: { ...scope, revision: 1, state: running ? "running" : "completed", runId: running ? scope.runId : null,
      history: running ? [{ role: "user", content: "fixture" }] : [], liveTrace: running ? frame() : undefined },
  });
  const rpc = {
    supportsCapability: capability => capability === LIVE_TRACE_CAPABILITY,
    setLiveTraceListener: listener => { notify = listener; },
    async request(method, params) {
      if (method === "workspace.list") return { revision: 1, syntheticOnly: true, workspaces: [{ workspaceId: scope.workspaceId, active: true }] };
      if (method === "workspace.session.send") { await awaited; running = true; return { runId: scope.runId }; }
      return snapshot(params.agentId ?? scope.agentId);
    },
  };
  const model = new WorkspaceDevModel(rpc, () => id(7));
  await model.selectWorkspace(scope.workspaceId);
  model.setDraft("fixture");
  const sent = model.send();
  notify(frame());
  assert.equal(model.getLiveTraceSnapshot(), null);
  acknowledged();
  await sent;
  assert.equal(model.getLiveTraceSnapshot()?.elapsedMs, 65_000);
  notify(frame({ elapsedMs: 64_999 }));
  assert.equal(model.getLiveTraceSnapshot()?.elapsedMs, 65_000);
  notify(frame({ elapsedMs: 65_010 }));
  assert.equal(model.getLiveTraceSnapshot()?.elapsedMs, 65_010);
  model.assistantPreview(null);
  notify(frame({ elapsedMs: 65_015 }));
  assert.equal(model.getLiveTraceSnapshot()?.elapsedMs, 65_015, "the step stream is independent of preview");
  await model.selectAgent(other.agentId);
  assert.equal(model.getSnapshot().agentId, other.agentId);
  await model.selectAgent(scope.agentId);
  assert.equal(model.getSnapshot().agentId, scope.agentId);
  notify(frame({ elapsedMs: 65_020 }));
  assert.equal(model.getLiveTraceSnapshot(), null);
});

test("public summary clears immediately when disabled and never resumes halfway through the same run", async () => {
  let notify, running = false, allowAck;
  const agent = { agentId: scope.agentId, state: "active", identity: { displayName: "Fixture" }, runtime: { id: "pi", available: true } };
  const summary = { text: "Only current public summary", truncated: false };
  const settings = [];
  const rpc = {
    supportsCapability: capability => [LIVE_TRACE_CAPABILITY, REASONING_SUMMARY_CAPABILITY].includes(capability),
    setLiveTraceListener(listener) { notify = listener; },
    async request(method, params) {
      if (method === "workspace.list") return { revision: 1, syntheticOnly: true, workspaces: [{ workspaceId: scope.workspaceId, active: true }] };
      if (method === "workspace.session.send") { running = true; return { runId: scope.runId }; }
      if (method === "workspace.live-trace.reasoning-summary.set") {
        settings.push(params);
        return new Promise(resolve => { allowAck = () => resolve(params); });
      }
      return { ...scope, selectedAgentId: scope.agentId, syntheticOnly: true, agents: [agent], approvals: [], connections: { defaultConnectionId: "one", connections: [] },
        conversation: { ...scope, revision: 1, state: running ? "running" : "completed", runId: running ? scope.runId : null,
          history: running ? [{ role: "user", content: "Fixture" }] : [],
          ...(running ? { liveTrace: frame({ reasoningSummary: summary }) } : {}) } };
    },
  };
  const model = new WorkspaceDevModel(rpc, () => id(7));
  await model.selectWorkspace(scope.workspaceId);
  model.setDraft("fixture");
  await model.send();
  assert.deepEqual(model.getReasoningSummarySnapshot(), summary);
  assert.doesNotMatch(JSON.stringify(model.getSnapshot()), /Only current public summary/);
  const disabling = model.setReasoningSummary(false);
  assert.equal(model.getReasoningSummarySnapshot(), null);
  assert.equal(model.getLiveTraceSnapshot().reasoningSummary, undefined);
  notify(frame({ reasoningSummary: summary, elapsedMs: 65_100 }));
  assert.equal(model.getReasoningSummarySnapshot(), null);
  allowAck();
  assert.equal(await disabling, true);
  const enabling = model.setReasoningSummary(true);
  allowAck();
  assert.equal(await enabling, true);
  notify(frame({ reasoningSummary: summary, elapsedMs: 65_200 }));
  assert.equal(model.getReasoningSummarySnapshot(), null);
  assert.deepEqual(settings, [{ enabled: false }, { enabled: true }]);
  await model.selectAgent(scope.agentId);
  notify(frame({ reasoningSummary: summary, elapsedMs: 65_400 }));
  assert.equal(model.getReasoningSummarySnapshot(), null);
});
const bundled = await build({
  stdin: { contents: 'export { WorkspaceTraceStatus, WorkspaceTraceResult } from "./src/WorkspaceLiveTrace.tsx"; export { Transcript } from "./src/WorkspaceLocalDev.tsx";',
    resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "tsx" },
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], loader: { ".css": "empty", ".svg": "dataurl" }, write: false,
});
const compiled = { exports: {} };
new Function("require", "module", "exports", bundled.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { Transcript, WorkspaceTraceStatus, WorkspaceTraceResult } = compiled.exports;

test("the three locales share one status, one stop, and waiting suppresses quiet", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), props = { runtime: "Pi", t, canStop: true, stop() {} };
    const live = renderToStaticMarkup(createElement(WorkspaceTraceStatus, { ...props, trace: parseWorkspaceLiveTrace(frame()) }));
    assert.equal((live.match(/role="status"/g) || []).length, 1);
    assert.equal((live.match(/<button/g) || []).length, 1);
    assert.match(live, /notes\.md/);
    const waiting = renderToStaticMarkup(createElement(WorkspaceTraceStatus, {
      ...props, trace: parseWorkspaceLiveTrace(frame({ waitingFor: "question", phase: "waiting" })),
    }));
    assert.ok(waiting.includes(t("ws.wait.question")));
    assert.doesNotMatch(waiting, /notes\.md/);
    assert.equal((waiting.match(/wsd-wait-stop/g) || []).length, 1);
    const rateLimit = parseWorkspaceLiveTrace(frame({ waitingFor: "rate_limit", phase: "waiting" }));
    const rateLimitStatus = renderToStaticMarkup(createElement(WorkspaceTraceStatus, { ...props, trace: rateLimit }));
    assert.ok(rateLimitStatus.includes(t("ws.rateLimit.waiting")));
    assert.doesNotMatch(rateLimitStatus, /notes\.md/);
    assert.equal((rateLimitStatus.match(/wsd-wait-stop/g) || []).length, 1);
    const pendingFolder = renderToStaticMarkup(createElement(WorkspaceTraceStatus, {
      ...props, trace: parseWorkspaceLiveTrace(frame()), waitingForFolder: true,
    }));
    assert.ok(pendingFolder.includes(t("ws.folderAccess.waiting")));
    assert.doesNotMatch(pendingFolder, /notes\.md/);
    const incomplete = renderToStaticMarkup(createElement(WorkspaceTraceResult, { t, report: report([], "incomplete") }));
    assert.ok(incomplete.includes(t("ws.trace.incomplete")));
    assert.match(incomplete, /data-trace-result="incomplete"/);
    assert.doesNotMatch(incomplete, /<details|wsd-trace-duration/);
  }
});

test("only the thinking status uses the latest public sentence and dangerous-looking text stays inert", () => {
  const reasoningSummary = { text: "Previous sentence. <script>Latest</script>!", truncated: false };
  const t = makeT("en"), props = { t, canStop: true, stop() {} };
  const trace = parseWorkspaceLiveTrace(frame({ active: [], phase: "thinking", reasoningSummary }), true);
  const html = renderToStaticMarkup(createElement(WorkspaceTraceStatus, { ...props, trace }));
  assert.match(html, /&lt;script&gt;Latest&lt;\/script&gt;!/);
  assert.doesNotMatch(html, /Previous sentence|<script>/);
  assert.equal((html.match(/<button/g) || []).length, 1);
  const waiting = renderToStaticMarkup(createElement(WorkspaceTraceStatus, { ...props, trace: { ...trace, phase: "waiting", waitingFor: "question" } }));
  assert.doesNotMatch(waiting, /Latest/);
});

test("a successful turn has a log on its final reply and no inline timing or steps", () => {
  const step = starts(1, 1), t = makeT("en");
  const history = [{ role: "user", content: "Read the notes" },
    { role: "assistant", text: "I’ll take a look.", tools: [] },
    { role: "assistant", text: "Read the notes already.", tools: [] }];
  const props = { history, t, stages: [report([step, ends(2, step)], "completed")] };
  const html = renderToStaticMarkup(createElement(Transcript, { ...props, onViewLog() {} }));
  assert.equal((html.match(/View log/g) ?? []).length, 1);
  assert.ok(html.indexOf("Read the notes already.") < html.indexOf("View log"));
  assert.doesNotMatch(html, /wsd-trace-result|wsd-runtime-stages|wsd-timing-chip|notes\.md/);
  const old = renderToStaticMarkup(createElement(Transcript, { ...props, stages: [] }));
  assert.doesNotMatch(old, /View log|wsd-trace-result|wsd-timing-chip/);
});

test("failed steps stay in one line and active labels omit private tool names and ordinary elapsed time", () => {
  const named = starts(1, 1, "read_file", "notes.md");
  const failed = starts(3, 2, "list_files", "docs");
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale);
    const error = report([named, ends(2, named), failed, ends(4, failed, "runtime_failed")], "error");
    const html = renderToStaticMarkup(createElement(WorkspaceTraceResult, { t, report: error, onViewLog() {} }));
    assert.ok(html.includes(t("ws.trace.failedSteps", { n: 1 })));
    assert.ok(html.includes(t("ws.trace.log")));
    assert.doesNotMatch(html, /notes\.md|wsd-trace-duration|<details|wsd-runtime-stages/);
    const genericActivity = frame().active.map(span => ({ ...span, toolName: "private_tool", targetLabel: undefined }));
    const live = renderToStaticMarkup(createElement(WorkspaceTraceStatus, {
      t, canStop: true, stop() {}, trace: frame({ active: genericActivity }),
    }));
    assert.ok(live.includes(t("ws.trace.action.generic")));
    assert.doesNotMatch(live, /private_tool|Name hidden|名字不显示|名稱隱藏|wsd-trace-duration/);
  }
});

test("checked work groups only adjacent settled actions with matching visible targets and outcomes", () => {
  const end = (seq, tool, target, outcome = "completed") => ends(seq, starts(1, seq, tool, target), null, outcome);
  const value = checkedWork(report([
    starts(1, 1, "read_file", "unfinished.md"), end(2, "read_file", "a.md"), end(3, "workspace_verify", "a.md"),
    end(4, "workspace_read", "b.md"), end(5, "read_file", "b.md", "error"), end(6, "read_file", "b.md", "cancelled"),
    end(7, "apply_patch", "edit.md"), end(8, "workspace_write", "created.md"),
    end(9, "workspace_search", "find.md"), end(10, "web_search", "find.md"), end(11, "web_search", "find.md"),
    end(12, "ls", "folder"), end(13, "exec", "npm"), end(14, "private_tool_name", "hidden.md"),
    end(15, "read_file", "a.md"), end(16, "read_file", ".env.local"), end(17, "read_file", "home/private.md"),
  ], "completed"));
  assert.deepEqual(value.counts, { read: 8, search: 3, list: 1, command: 1, generic: 1 });
  assert.equal(value.failures, 1);
  assert.deepEqual(value.rows.map(({ action, target, count, outcome, web }) => [action, target, count, outcome, web]), [
    ["read", "a.md", 2, "completed", false], ["read", "b.md", 1, "completed", false],
    ["read", "b.md", 1, "error", false], ["read", "b.md", 1, "cancelled", false],
    ["search", "find.md", 1, "completed", false], ["search", "find.md", 2, "completed", true],
    ["list", "folder", 1, "completed", false], ["command", "npm", 1, "completed", false],
    ["generic", undefined, 1, "completed", false], ["read", "a.md", 1, "completed", false],
    ["read", undefined, 2, "completed", false],
  ]);
  assert.doesNotMatch(JSON.stringify(value), /private_tool_name|hidden\.md|unfinished|\.env|home\/|durationMs|errorKind|attemptId/);
});

test("checked work needs a completed reply and never uses an open or write-only tool", () => {
  const read = starts(1, 1);
  const write = starts(2, 2, "write_file", "new.md");
  assert.equal(checkedWork(report([read, ends(3, read)])).rows.length, 0);
  assert.equal(checkedWork(report([read, ends(3, read)], "cancelled")).rows.length, 0);
  assert.equal(checkedWork(report([read, write, ends(3, write)], "completed")).rows.length, 0);
});


test("live trace retains read scope only with ACK, without rejecting the rest for unknown values", () => {
  const source = frame();
  const withScope = {...source, report: {...source.report, runtime: {...source.report.runtime, readScope: "not_narrowed"}}};
  assert.equal(parseWorkspaceLiveTrace(withScope).report.runtime.readScope, undefined);
  assert.equal(parseWorkspaceLiveTrace(withScope, false, false, false, false, true).report.runtime.readScope, "not_narrowed");
  withScope.report.runtime.readScope = "future_value";
  assert.deepEqual(parseWorkspaceLiveTrace(withScope, false, false, false, false, true), parseWorkspaceLiveTrace(source));
});
