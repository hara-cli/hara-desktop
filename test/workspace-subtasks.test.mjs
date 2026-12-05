import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { makeT } from "../src/i18n.ts";
import {
  CHAT_WORK_SUBTASKS_CAPABILITY,
  LIVE_SUBTASKS_CAPABILITY,
  MAX_MORE_SUBTASKS,
  MAX_SUBTASKS,
  MAX_SUBTASK_STEPS,
  SUBTASK_CORE_TOOL_NAMES,
  SUBTASK_HIDDEN,
  formatSubtaskElapsed,
  isSubtaskWaitingResolved,
  parseSubtaskProjection,
  parseWorkSubtaskItem,
  subtaskElapsedBaseMs,
  subtaskToolCopyKey,
  summarizeSubtasks,
} from "../src/workspace-chat-subtasks.ts";
import { CHAT_WORK_CAPABILITY, parseConversationWork } from "../src/workspace-chat-work.ts";
import { LIVE_TRACE_CAPABILITY, parseWorkspaceLiveTrace } from "../src/workspace-live-trace.ts";
import { CHAT_WORK_WEB_SEARCH_CAPABILITY, LIVE_WEB_SEARCH_CAPABILITY } from "../src/workspace-web-search.ts";
import { WorkspaceDevConnectionClient } from "../src/workspace-dev-rpc.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "10000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "ws_10000000-0000-4000-8000-000000000002";
const GEN_ID = "10000000-0000-4000-8000-000000000003";
const SESSION_ID = "10000000-0000-4000-8000-000000000004";
const RUN_ID = "10000000-0000-4000-8000-000000000005";
const CORE_ID = "10000000-0000-4000-8000-000000000006";
const AGENT_MAIN = "ag_10000000-0000-4000-8000-000000000007";
const AGENT_A = "ag_11111111-1111-4111-8111-111111111111";
const AGENT_B = "ag_22222222-2222-4222-8222-222222222222";

function makeReport(state = "completed", extraEvents = []) {
  return {
    schemaVersion: 1,
    workspaceId: WORKSPACE_ID,
    resourceGeneration: GEN_ID,
    agentId: AGENT_MAIN,
    sessionId: SESSION_ID,
    runId: RUN_ID,
    attemptId: ATTEMPT_ID,
    historyStart: 0,
    provenance: { startedAt: "2026-12-05T10:00:00.000Z", coreInstanceId: CORE_ID },
    runtime: { id: "pi", version: "1.5.0", loginSource: "unknown", model: "m1", effort: null, effortSource: "auto" },
    state,
    durationMs: state === "running" ? null : 1500,
    errorKind: null,
    events: [
      { seq: 1, kind: "tool_call", phase: "start", offsetMs: 100, durationMs: null, call: 1, toolName: "workspace_read", outcome: null, source: "host", errorKind: null },
      { seq: 2, kind: "tool_call", phase: "end", offsetMs: 150, durationMs: 50, call: 1, toolName: "workspace_read", outcome: "completed", source: "host", errorKind: null },
      { seq: 3, kind: "tool_call", phase: "start", offsetMs: 200, durationMs: null, call: 2, toolName: "agent_contact", outcome: null, source: "host", errorKind: null },
      { seq: 4, kind: "tool_call", phase: "end", offsetMs: 800, durationMs: 600, call: 2, toolName: "agent_contact", outcome: "completed", source: "host", errorKind: null },
      ...extraEvents,
    ],
    droppedEvents: 0,
  };
}

function makeItem(overrides = {}) {
  return {
    id: UUID_1,
    startSeq: 3,
    agentId: AGENT_A,
    name: "Design Helper",
    taskLabel: "Review layout hierarchy",
    status: "completed",
    startedOffsetMs: 200,
    durationMs: 600,
    steps: 4,
    resultCode: "verified",
    ...overrides,
  };
}

function makeAgent(agentId, displayName, state = "active") {
  return {
    agentId,
    kind: "colleague",
    state,
    identity: { displayName },
    runtime: { id: "pi", label: "Pi", available: true },
  };
}

async function loadSubtaskComponents() {
  const require = createRequire(import.meta.url);
  const bundle = await build({
    stdin: {
      contents: [
        'export { WorkspaceSubtasksCard } from "./src/WorkspaceSubtasksCard.tsx";',
        'export { WorkspaceTraceStatus } from "./src/WorkspaceLiveTrace.tsx";',
      ].join("\n"),
      resolveDir: root,
      loader: "tsx",
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    external: ["react"],
    loader: { ".css": "empty", ".svg": "dataurl" },
    write: false,
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(require, mod, mod.exports);
  const { createElement } = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  return { ...mod.exports, createElement, renderToStaticMarkup };
}

test("parseWorkSubtaskItem accepts all 6 terminal resultCodes, live running, HIDDEN, natural prose (N2), and >24h offsets (N3)", () => {
  const validPairs = [
    ["completed", "verified"],
    ["completed", "retained_receipt"],
    ["completed", "needs_input"],
    ["error", "usage_exhausted"],
    ["error", "failed"],
    ["cancelled", "cancelled"],
  ];
  for (const [status, resultCode] of validPairs) {
    const parsed = parseWorkSubtaskItem(makeItem({ status, resultCode }), "persisted");
    assert.ok(parsed, `expected valid persisted pair ${status}/${resultCode}`);
    assert.equal(parsed.status, status);
    assert.equal(parsed.resultCode, resultCode);
  }

  const hidden = parseWorkSubtaskItem(makeItem({ name: SUBTASK_HIDDEN, taskLabel: SUBTASK_HIDDEN }), "persisted");
  assert.ok(hidden);
  assert.equal(hidden.name, SUBTASK_HIDDEN);
  assert.equal(hidden.taskLabel, SUBTASK_HIDDEN);

  // N2: natural prose mentioning password/token allowed by Core must not be dropped
  for (const label of ["Fix password: reset flow", "Rotate token: refresh logic"]) {
    assert.ok(parseWorkSubtaskItem(makeItem({ taskLabel: label }), "persisted"), `should allow natural prose: ${label}`);
  }
  // N3: >24h offsets/durations allowed
  assert.ok(parseWorkSubtaskItem(makeItem({ startedOffsetMs: 100_000_000, durationMs: 100_000_000 }), "persisted"));

  const liveRunning = parseWorkSubtaskItem(
    {
      id: UUID_1,
      startSeq: 3,
      agentId: AGENT_A,
      name: "Researcher",
      taskLabel: "Check release notes",
      status: "running",
      startedOffsetMs: 200,
      durationMs: null,
      steps: 2,
      lastToolName: "workspace_search",
      cancellable: false,
    },
    "live",
  );
  assert.ok(liveRunning);
  assert.equal(liveRunning.lastToolName, "workspace_search");
  assert.equal(liveRunning.cancellable, false);
});

test("parseWorkSubtaskItem and parseSubtaskProjection enforce closed schema and bounds", () => {
  assert.equal(parseWorkSubtaskItem({ ...makeItem(), summary: "leaked child prose" }, "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "done" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "running", durationMs: null, resultCode: undefined }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "running", durationMs: 10, resultCode: undefined }), "live"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "running", durationMs: null, resultCode: "verified" }), "live"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ durationMs: null }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "completed", resultCode: "failed" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "error", resultCode: "verified" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "cancelled", resultCode: "failed" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ lastToolName: "workspace_read" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ cancellable: false }), "persisted"), null);
  assert.equal(
    parseWorkSubtaskItem(makeItem({ status: "running", durationMs: null, resultCode: undefined, lastToolName: "mcp__secret__tool" }), "live"),
    null,
  );
  assert.equal(parseWorkSubtaskItem(makeItem({ name: "Bad\u200bName" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ taskLabel: "Line1\nLine2" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ taskLabel: "use sk-proj-1234567890" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ taskLabel: "run --password=supersecret" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ name: "a".repeat(41) }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ taskLabel: "b".repeat(61) }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ steps: MAX_SUBTASK_STEPS + 1 }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ steps: -1 }), "persisted"), null);

  const report = makeReport();
  assert.equal(parseSubtaskProjection([], undefined, "persisted", report), null);
  assert.equal(parseSubtaskProjection(undefined, 2, "persisted", report), null);
  assert.equal(parseSubtaskProjection([makeItem()], 0, "persisted", report), null);
  assert.equal(parseSubtaskProjection([makeItem()], MAX_MORE_SUBTASKS + 1, "persisted", report), null);
  assert.equal(parseSubtaskProjection([makeItem({ startSeq: 99 })], undefined, "persisted", report), null);

  const report2 = makeReport("completed", [
    { seq: 5, kind: "tool_call", phase: "start", offsetMs: 900, durationMs: null, call: 3, toolName: "agent_contact", outcome: null, source: "host", errorKind: null },
  ]);
  assert.equal(
    parseSubtaskProjection([makeItem({ id: UUID_1, startSeq: 3 }), makeItem({ id: UUID_1, startSeq: 5 })], undefined, "persisted", report2),
    null,
  );
  assert.equal(
    parseSubtaskProjection([makeItem({ id: UUID_1, startSeq: 5 }), makeItem({ id: UUID_2, startSeq: 3 })], undefined, "persisted", report2),
    null,
  );

  const seventeen = Array.from({ length: MAX_SUBTASKS + 1 }, (_, i) =>
    makeItem({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      startSeq: i + 1,
    }),
  );
  assert.equal(parseSubtaskProjection(seventeen, undefined, "live"), null);
});

test("parseConversationWork strips unnegotiated subtasks and drops malformed subtasks without erasing verified tools (b98315d pattern)", () => {
  const report = makeReport();
  const baseCard = {
    version: 1,
    attemptId: ATTEMPT_ID,
    tools: [{ endSeq: 2, query: "release notes" }],
    subtasks: [makeItem()],
    moreSubtasks: 2,
  };

  const unnegotiated = parseConversationWork(baseCard, report, false, false, false, "Reply", false);
  assert.ok(unnegotiated, "unnegotiated extra subtasks must not crash the card");
  assert.equal(unnegotiated.tools.length, 1);
  assert.equal(Object.hasOwn(unnegotiated, "subtasks"), false);
  assert.equal(Object.hasOwn(unnegotiated, "moreSubtasks"), false);

  const negotiated = parseConversationWork(baseCard, report, false, false, false, "Reply", true);
  assert.ok(negotiated);
  assert.equal(negotiated.subtasks?.length, 1);
  assert.equal(negotiated.moreSubtasks, 2);

  const malformed = parseConversationWork(
    { ...baseCard, subtasks: [{ ...makeItem(), leakedProse: "secret" }] },
    report,
    false,
    false,
    false,
    "Reply",
    true,
  );
  assert.ok(malformed, "malformed subtasks must degrade independently");
  assert.equal(malformed.tools.length, 1);
  assert.equal(Object.hasOwn(malformed, "subtasks"), false);
  assert.equal(Object.hasOwn(malformed, "moreSubtasks"), false);

  const orphanMore = parseConversationWork(
    { version: 1, attemptId: ATTEMPT_ID, tools: [{ endSeq: 2, query: "ok" }], moreSubtasks: 3 },
    report,
    false,
    false,
    false,
    "Reply",
    true,
  );
  assert.ok(orphanMore);
  assert.equal(orphanMore.tools.length, 1);
  assert.equal(Object.hasOwn(orphanMore, "moreSubtasks"), false);
});

test("parseWorkspaceLiveTrace strips unnegotiated subtasks and degrades malformed live subtasks safely", () => {
  const runningReport = makeReport("running");
  const livePayload = {
    report: runningReport,
    delivery: "live",
    elapsedMs: 12_500,
    steps: 2,
    phase: "tool",
    waitingFor: null,
    active: [],
    subtasks: [
      {
        id: UUID_1,
        startSeq: 3,
        agentId: AGENT_A,
        name: "Helper",
        taskLabel: "Check docs",
        status: "running",
        startedOffsetMs: 2_500,
        durationMs: null,
        steps: 1,
        lastToolName: "workspace_read",
        cancellable: false,
      },
    ],
    moreSubtasks: 1,
  };

  const stripped = parseWorkspaceLiveTrace(livePayload, false, false, false, false);
  assert.ok(stripped);
  assert.equal(Object.hasOwn(stripped, "subtasks"), false);
  assert.equal(Object.hasOwn(stripped, "moreSubtasks"), false);

  const allowed = parseWorkspaceLiveTrace(livePayload, false, false, false, true);
  assert.ok(allowed);
  assert.equal(allowed.subtasks?.length, 1);
  assert.equal(allowed.moreSubtasks, 1);

  const degraded = parseWorkspaceLiveTrace(
    { ...livePayload, subtasks: [{ ...livePayload.subtasks[0], extra: 1 }] },
    false,
    false,
    false,
    true,
  );
  assert.ok(degraded);
  assert.equal(Object.hasOwn(degraded, "subtasks"), false);
});

test("B1 historical summary, Q2 elapsed, and Q3 counts follow exact Core contract", () => {
  assert.equal(subtaskElapsedBaseMs(12_500, 2_500), 10_000);
  assert.equal(subtaskElapsedBaseMs(1_000, 2_500), 0);
  assert.equal(formatSubtaskElapsed(0), "0:00");
  assert.equal(formatSubtaskElapsed(5_999), "0:05");
  assert.equal(formatSubtaskElapsed(83_000), "1:23");
  assert.equal(formatSubtaskElapsed(724_000), "12:04");

  const waitingOnly = [makeItem({ id: UUID_1, startSeq: 1, agentId: AGENT_A, status: "completed", resultCode: "needs_input" })];
  assert.deepEqual(summarizeSubtasks(waitingOnly, undefined, false), { total: 1, waiting: 1, unfinished: 0, defaultExpanded: true });
  // B1: historical needs_input is not counted in waiting and does not auto-expand
  assert.deepEqual(summarizeSubtasks(waitingOnly, undefined, true), { total: 1, waiting: 0, unfinished: 0, defaultExpanded: false });
  // Live colleague status update: still paused/awaiting_user on SAME runId -> still waiting;
  // once answered (completed) OR paused on a DIFFERENT runId -> resolved immediately.
  const stillWaitingMap = new Map([[AGENT_A, { agentId: AGENT_A, runId: UUID_1, taskState: "paused", completionState: "awaiting_user", hasPendingQuestion: true }]]);
  const answeredMap = new Map([[AGENT_A, { agentId: AGENT_A, runId: UUID_1, taskState: "completed", completionState: "verified", hasPendingQuestion: false }]]);
  const differentRunMap = new Map([[AGENT_A, { agentId: AGENT_A, runId: UUID_2, taskState: "paused", completionState: "awaiting_user", hasPendingQuestion: true }]]);
  assert.equal(isSubtaskWaitingResolved(waitingOnly[0], stillWaitingMap), false);
  assert.equal(isSubtaskWaitingResolved(waitingOnly[0], answeredMap), true);
  assert.equal(isSubtaskWaitingResolved(waitingOnly[0], differentRunMap), true);
  assert.deepEqual(summarizeSubtasks(waitingOnly, undefined, false, stillWaitingMap), { total: 1, waiting: 1, unfinished: 0, defaultExpanded: true });
  assert.deepEqual(summarizeSubtasks(waitingOnly, undefined, false, answeredMap), { total: 1, waiting: 0, unfinished: 0, defaultExpanded: false });
  assert.deepEqual(summarizeSubtasks(waitingOnly, undefined, false, differentRunMap), { total: 1, waiting: 0, unfinished: 0, defaultExpanded: false });

  const mixed = [
    makeItem({ id: UUID_1, startSeq: 1, agentId: AGENT_A, status: "completed", resultCode: "needs_input" }),
    makeItem({ id: UUID_2, startSeq: 2, agentId: AGENT_B, status: "error", resultCode: "failed" }),
    makeItem({ id: UUID_3, startSeq: 3, agentId: AGENT_B, status: "cancelled", resultCode: "cancelled" }),
  ];
  assert.deepEqual(summarizeSubtasks(mixed, 11, false), { total: 14, waiting: 1, unfinished: 2, defaultExpanded: true });
  assert.deepEqual(summarizeSubtasks(mixed, 11, true), { total: 14, waiting: 0, unfinished: 2, defaultExpanded: true });

  for (const tool of SUBTASK_CORE_TOOL_NAMES) {
    assert.match(subtaskToolCopyKey(tool), /^ws\.subtasks\.tool\./);
  }
  assert.equal(subtaskToolCopyKey("unknown_mcp_tool"), "ws.subtasks.tool.generic");
});

test("B3 re-initialize clears LIVE_SUBTASKS_CAPABILITY unconditionally even when LIVE_WEB_SEARCH_CAPABILITY was also active", async () => {
  class FakeSocket extends EventTarget {
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 1;
    sent = [];
    send(raw) { this.sent.push(JSON.parse(raw)); }
    close() { this.readyState = 3; }
    deliver(msg) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(msg) })); }
  }
  const origWs = globalThis.WebSocket;
  let socket;
  globalThis.WebSocket = class extends FakeSocket {
    constructor() { super(); socket = this; }
  };
  let liveCleared = 0;
  try {
    const tok = "a".repeat(64);
    const client = new WorkspaceDevConnectionClient({
      port: 12345, token: tok, instanceId: "inst-1", root: "/tmp/fixture", syntheticOnly: false, executionMode: "workspace",
    }, () => {});
    client.setLiveTraceListener(v => { if (v === null) liveCleared++; });
    const init1 = client.initialize(tok, undefined, true);
    const req1 = socket.sent[0];
    socket.deliver({
      jsonrpc: "2.0",
      id: req1.id,
      result: {
        syntheticOnly: false,
        executionMode: "workspace",
        capabilities: [
          "workspace.v1",
          LIVE_TRACE_CAPABILITY,
          LIVE_WEB_SEARCH_CAPABILITY,
          LIVE_SUBTASKS_CAPABILITY,
          CHAT_WORK_CAPABILITY,
          CHAT_WORK_WEB_SEARCH_CAPABILITY,
          CHAT_WORK_SUBTASKS_CAPABILITY,
        ],
      },
    });
    await init1;
    assert.equal(client.supportsCapability(LIVE_WEB_SEARCH_CAPABILITY), true);
    assert.equal(client.supportsCapability(LIVE_SUBTASKS_CAPABILITY), true);
    assert.equal(client.supportsCapability(CHAT_WORK_SUBTASKS_CAPABILITY), true);

    // Start re-initialize: while in-flight, BOTH live capabilities and chat-work subtasks must be cleared immediately
    const init2 = client.initialize("tok", undefined, true);
    assert.equal(client.supportsCapability(LIVE_WEB_SEARCH_CAPABILITY), false);
    assert.equal(client.supportsCapability(LIVE_SUBTASKS_CAPABILITY), false, "B3: LIVE_SUBTASKS must not be short-circuited");
    assert.equal(client.supportsCapability(CHAT_WORK_SUBTASKS_CAPABILITY), false);
    assert.equal(liveCleared, 1);

    // Complete re-initialize without subtasks capability
    const req2 = socket.sent[1];
    socket.deliver({
      jsonrpc: "2.0",
      id: req2.id,
      result: {
        syntheticOnly: false,
        executionMode: "workspace",
        capabilities: ["workspace.v1", LIVE_TRACE_CAPABILITY, CHAT_WORK_CAPABILITY],
      },
    });
    await init2;
    assert.equal(client.supportsCapability(LIVE_SUBTASKS_CAPABILITY), false);
    assert.equal(client.supportsCapability(CHAT_WORK_SUBTASKS_CAPABILITY), false);
  } finally {
    globalThis.WebSocket = origWs;
  }
});

test("B4 every --hara-* CSS variable used in workspace-subtasks.css exists in hara-tokens.generated.css", () => {
  const css = fs.readFileSync(path.join(root, "src/workspace-subtasks.css"), "utf8");
  const tokens = fs.readFileSync(path.join(root, "src/hara-tokens.generated.css"), "utf8");
  const refs = [...css.matchAll(/var\((--hara-[a-z0-9-]+)(?:,[^)]+)?\)/g)].map(m => m[1]);
  assert.ok(refs.length > 0);
  for (const token of new Set(refs)) {
    assert.ok(tokens.includes(`${token}:`), `undefined token in workspace-subtasks.css: ${token}`);
  }
});

test("N5 real React render: B1 historical, B2 active & toConv copy, N4 English ASCII colon, HIDDEN, no steps/duration/stop", async () => {
  const { WorkspaceSubtasksCard, WorkspaceTraceStatus, createElement, renderToStaticMarkup } = await loadSubtaskComponents();
  const activeAgent = makeAgent(AGENT_A, "Design Helper", "active");
  const pausedAgent = makeAgent(AGENT_B, "Paused Helper", "paused");

  // 1. Latest turn with needs_input (active) + retained_receipt (paused -> no button) + HIDDEN
  const latestItems = [
    makeItem({ id: UUID_1, startSeq: 1, agentId: AGENT_A, name: "Design Helper", taskLabel: "<img onerror=alert(1)>", status: "completed", resultCode: "needs_input" }),
    makeItem({ id: UUID_2, startSeq: 2, agentId: AGENT_B, name: SUBTASK_HIDDEN, taskLabel: SUBTASK_HIDDEN, status: "completed", resultCode: "retained_receipt" }),
  ];
  const latestZh = renderToStaticMarkup(createElement(WorkspaceSubtasksCard, {
    subtasks: latestItems,
    moreSubtasks: 3,
    historical: false,
    agents: [activeAgent, pausedAgent],
    onSelectAgent: () => {},
    onViewLog: () => {},
    t: makeT("zh-Hant"),
  }));
  assert.match(latestZh, /aria-expanded="true"/, "latest needs_input auto-expands");
  assert.match(latestZh, /Hara 委派的同事：5 位/, "Q3 total includes moreSubtasks (2+3)");
  assert.match(latestZh, /1 位在等你/);
  assert.match(latestZh, /在等你回答/);
  assert.match(latestZh, /到 Design Helper 的對話/, "B2 active colleague gets toConv link");
  assert.doesNotMatch(latestZh, /到這位同事的對話/, "B2 paused colleague gets no jump link");
  assert.match(latestZh, /（任務內容已隱藏）/);
  assert.match(latestZh, /另外 3 位沒有列出/);
  assert.match(latestZh, /查看記錄/);
  assert.doesNotMatch(latestZh, /<img /i, "taskLabel must stay pure escaped text");
  assert.doesNotMatch(latestZh, /600ms|steps/i);

  // Active hidden-name colleague gets toConvHidden
  const hiddenActive = renderToStaticMarkup(createElement(WorkspaceSubtasksCard, {
    subtasks: [makeItem({ id: UUID_1, startSeq: 1, agentId: AGENT_A, name: SUBTASK_HIDDEN, status: "completed", resultCode: "needs_input" })],
    historical: false,
    agents: [activeAgent],
    onSelectAgent: () => {},
    t: makeT("zh-Hant"),
  }));
  assert.match(hiddenActive, /到這位同事的對話/, "B2 HIDDEN name uses toConvHidden");

  // 2. B1 historical needs_input-only: collapsed, no waiting badge
  const histCollapsed = renderToStaticMarkup(createElement(WorkspaceSubtasksCard, {
    subtasks: [makeItem({ id: UUID_1, startSeq: 1, agentId: AGENT_A, status: "completed", resultCode: "needs_input" })],
    historical: true,
    agents: [activeAgent],
    onSelectAgent: () => {},
    t: makeT("zh-Hant"),
  }));
  assert.match(histCollapsed, /aria-expanded="false"/, "B1 historical needs_input does not auto-expand");
  assert.doesNotMatch(histCollapsed, /位在等你/, "B1 historical needs_input not counted in waiting");

  // B1 historical with failed sibling (expanded): renders 當時在等你回答 / Was waiting for your answer, N4 English ASCII colon
  const histMixed = [
    makeItem({ id: UUID_1, startSeq: 1, agentId: AGENT_A, status: "completed", resultCode: "needs_input" }),
    makeItem({ id: UUID_2, startSeq: 2, agentId: AGENT_B, status: "error", resultCode: "failed" }),
  ];
  const histZh = renderToStaticMarkup(createElement(WorkspaceSubtasksCard, {
    subtasks: histMixed,
    historical: true,
    agents: [activeAgent, pausedAgent],
    onSelectAgent: () => {},
    t: makeT("zh-Hant"),
  }));
  assert.match(histZh, /aria-expanded="true"/);
  assert.match(histZh, /當時在等你回答/, "B1 historical row shows waitedThen copy");
  assert.doesNotMatch(histZh, /位在等你/);

  const histEn = renderToStaticMarkup(createElement(WorkspaceSubtasksCard, {
    subtasks: histMixed,
    historical: true,
    agents: [activeAgent, pausedAgent],
    onSelectAgent: () => {},
    t: makeT("en"),
  }));
  assert.match(histEn, /Colleagues Hara delegated to: 2/, "N4 English uses ASCII colon");
  assert.doesNotMatch(histEn, /：/, "N4 English must not contain full-width colon");
  assert.match(histEn, /Was waiting for your answer/);
  assert.match(histEn, /Go to Design Helper’s chat/);

  // Latest turn where colleague has already been answered (live status -> completed) switches to 當時在等你回答 immediately
  const answeredStatus = new Map([[AGENT_A, { agentId: AGENT_A, runId: UUID_1, taskState: "completed", completionState: "verified", hasPendingQuestion: false }]]);
  const answeredLatestHtml = renderToStaticMarkup(createElement(WorkspaceSubtasksCard, {
    subtasks: histMixed,
    historical: false,
    agents: [activeAgent, pausedAgent],
    colleagueStatuses: answeredStatus,
    onSelectAgent: () => {},
    t: makeT("zh-Hant"),
  }));
  assert.doesNotMatch(answeredLatestHtml, /位在等你/, "answered colleague drops from waiting summary before next assistant reply");
  assert.match(answeredLatestHtml, /當時在等你回答/, "answered colleague switches row text to waitedThen immediately");

  // 3. Live trace status: single stop button, running elapsed 0:10, settled sibling has no elapsed
  const liveTrace = {
    report: makeReport("running"),
    delivery: "live",
    elapsedMs: 12_500,
    phase: "tool",
    waitingFor: null,
    active: [],
    subtasks: [
      {
        id: UUID_1, startSeq: 1, agentId: AGENT_A, name: "Design Helper", taskLabel: "Check",
        status: "running", startedOffsetMs: 2_500, durationMs: null, steps: 2, lastToolName: "ask_user", cancellable: true,
      },
      {
        id: UUID_2, startSeq: 2, agentId: AGENT_B, name: "Done Helper", taskLabel: "Verify",
        status: "completed", startedOffsetMs: 1_000, durationMs: 500, steps: 1, resultCode: "verified",
      },
    ],
  };
  const liveHtml = renderToStaticMarkup(createElement(WorkspaceTraceStatus, {
    trace: liveTrace,
    t: makeT("zh-Hant"),
    stop: () => {},
    canStop: true,
    agents: [activeAgent, pausedAgent],
  }));
  assert.match(liveHtml, /正在等 1 位同事/);
  assert.match(liveHtml, /在問你問題/);
  assert.match(liveHtml, /已用 0:10/);
  assert.equal((liveHtml.match(/<button /g) ?? []).length, 1, "Slice 1 must have only the single main status stop button");
  assert.equal((liveHtml.match(/已用 /g) ?? []).length, 1, "settled sibling must not display elapsed time");
});
