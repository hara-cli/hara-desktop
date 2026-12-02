import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { makeT } from "../src/i18n.ts";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { LIVE_TRACE_CAPABILITY, matchesLiveTrace, parseWorkspaceLiveTrace, traceRows } from "../src/workspace-live-trace.ts";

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

const bundled = await build({
  stdin: { contents: 'export { WorkspaceTraceStatus, WorkspaceTraceSummary } from "./src/WorkspaceLiveTrace.tsx"; export { Transcript } from "./src/WorkspaceLocalDev.tsx";',
    resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "tsx" },
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], loader: { ".css": "empty", ".svg": "dataurl" }, write: false,
});
const compiled = { exports: {} };
new Function("require", "module", "exports", bundled.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { Transcript, WorkspaceTraceStatus, WorkspaceTraceSummary } = compiled.exports;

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
    const pendingFolder = renderToStaticMarkup(createElement(WorkspaceTraceStatus, {
      ...props, trace: parseWorkspaceLiveTrace(frame()), waitingForFolder: true,
    }));
    assert.ok(pendingFolder.includes(t("ws.folderAccess.waiting")));
    assert.doesNotMatch(pendingFolder, /notes\.md/);
    const incomplete = renderToStaticMarkup(createElement(WorkspaceTraceSummary, { t, report: report([], "incomplete") }));
    assert.ok(incomplete.includes(t("ws.trace.incomplete")));
    assert.match(incomplete, /<details[^>]*open=""/);
  }
});

test("finished steps fold before the reply and retain timing diagnostics, with the old Core view intact", () => {
  const step = starts(1, 1), t = makeT("en");
  const history = [{ role: "user", content: "Read the notes", text: "Read the notes" },
    { role: "assistant", text: "Read the notes already.", tools: [] }];
  const props = { history, t, stages: [report([step, ends(2, step)], "completed")] };
  const modern = renderToStaticMarkup(createElement(Transcript, { ...props, traceEnabled: true }));
  assert.ok(modern.includes("wsd-trace-summary"));
  assert.ok(modern.includes(t("ws.stages.copy")));
  assert.ok(modern.includes(t("ws.wait.technicalDetails")));
  assert.ok(!modern.includes(t("ws.stages.title")));
  assert.doesNotMatch(modern, /<details[^>]*open=""/);
  assert.ok(modern.indexOf("wsd-trace-summary") < modern.indexOf("Read the notes already."));
  assert.doesNotMatch(modern, /wsd-timing-chip/);
  const old = renderToStaticMarkup(createElement(Transcript, props));
  assert.doesNotMatch(old, /wsd-trace-summary/);
  assert.match(old, /wsd-timing-chip/);
});

test("trace labels describe verified actions or counted tool use without exposing hidden names", () => {
  const generic = starts(1, 1, "private_tool", null);
  const another = starts(3, 2, "another_private_tool", null);
  const named = starts(5, 3, "read_file", "notes.md");
  const unlabelled = starts(7, 4, "write_file", null);
  const failed = starts(9, 5, "list_files", "docs");
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), render = (events, durationMs = 90_000) => renderToStaticMarkup(createElement(WorkspaceTraceSummary, {
      t, report: { ...report(events, "completed"), durationMs },
    }));
    const html = render([generic, ends(2, generic), another, ends(4, another), named, ends(6, named),
      unlabelled, ends(8, unlabelled), failed, ends(10, failed, "runtime_failed")]);
    assert.ok(html.includes(t("ws.trace.toolsUsed", { n: 2 })));
    assert.ok(render([generic, ends(2, generic)]).includes(t("ws.trace.toolUsed")));
    assert.ok(html.includes(t("ws.trace.action.read")));
    assert.ok(html.includes("<bdi>notes.md</bdi>"));
    assert.ok(html.includes(t("ws.trace.action.write")));
    assert.ok(html.includes(t("ws.wait.failure.runtime_failed")));
    assert.match(html, /class="is-error"/);
    assert.doesNotMatch(html, /private_tool|hd-slow-dot|Name hidden|名字不显示|名稱隱藏/);
    assert.match(html, /1m 30s/);

    const genericActivity = frame().active.map(span => ({ ...span, toolName: "private_tool", targetLabel: undefined }));
    const live = renderToStaticMarkup(createElement(WorkspaceTraceStatus, {
      t, runtime: "Pi", canStop: true, stop() {}, trace: frame({ active: genericActivity }),
    }));
    assert.ok(live.includes(t("ws.trace.action.generic")));
    assert.doesNotMatch(live, /private_tool|Name hidden|名字不显示|名稱隱藏/);
  }
});
