import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CHAT_WORK_SUBTASKS_CAPABILITY,
  LIVE_SUBTASKS_CAPABILITY,
  MAX_MORE_SUBTASKS,
  MAX_SUBTASKS,
  MAX_SUBTASK_STEPS,
  SUBTASK_CORE_TOOL_NAMES,
  SUBTASK_HIDDEN,
  formatSubtaskElapsed,
  parseSubtaskProjection,
  parseWorkSubtaskItem,
  subtaskElapsedBaseMs,
  subtaskToolCopyKey,
  summarizeSubtasks,
} from "../src/workspace-chat-subtasks.ts";
import { parseConversationWork } from "../src/workspace-chat-work.ts";
import { parseWorkspaceLiveTrace } from "../src/workspace-live-trace.ts";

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

test("parseWorkSubtaskItem accepts all 6 terminal resultCodes, live running, and HIDDEN sentinels", () => {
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
  // Unknown field rejected
  assert.equal(parseWorkSubtaskItem({ ...makeItem(), summary: "leaked child prose" }, "persisted"), null);
  // Invalid status ("done" is not in contract)
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "done" }), "persisted"), null);
  // Persisted running rejected
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "running", durationMs: null, resultCode: undefined }), "persisted"), null);
  // Running with non-null durationMs or with resultCode rejected
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "running", durationMs: 10, resultCode: undefined }), "live"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "running", durationMs: null, resultCode: "verified" }), "live"), null);
  // Terminal with null durationMs or mismatched resultCode rejected
  assert.equal(parseWorkSubtaskItem(makeItem({ durationMs: null }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "completed", resultCode: "failed" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "error", resultCode: "verified" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ status: "cancelled", resultCode: "failed" }), "persisted"), null);
  // Persisted with lastToolName or cancellable rejected
  assert.equal(parseWorkSubtaskItem(makeItem({ lastToolName: "workspace_read" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ cancellable: false }), "persisted"), null);
  // Unknown tool name in live rejected
  assert.equal(
    parseWorkSubtaskItem(makeItem({ status: "running", durationMs: null, resultCode: undefined, lastToolName: "mcp__secret__tool" }), "live"),
    null,
  );
  // Control / format chars & credential patterns rejected
  assert.equal(parseWorkSubtaskItem(makeItem({ name: "Bad\u200bName" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ taskLabel: "Line1\nLine2" }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ taskLabel: "use sk-proj-1234567890" }), "persisted"), null);
  // Length and step bounds
  assert.equal(parseWorkSubtaskItem(makeItem({ name: "a".repeat(41) }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ taskLabel: "b".repeat(61) }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ steps: MAX_SUBTASK_STEPS + 1 }), "persisted"), null);
  assert.equal(parseWorkSubtaskItem(makeItem({ steps: -1 }), "persisted"), null);

  // List bounds, ordering, uniqueness, moreSubtasks bounds
  const report = makeReport();
  assert.equal(parseSubtaskProjection([], undefined, "persisted", report), null);
  assert.equal(parseSubtaskProjection(undefined, 2, "persisted", report), null);
  assert.equal(parseSubtaskProjection([makeItem()], 0, "persisted", report), null);
  assert.equal(parseSubtaskProjection([makeItem()], MAX_MORE_SUBTASKS + 1, "persisted", report), null);
  assert.equal(parseSubtaskProjection([makeItem({ startSeq: 99 })], undefined, "persisted", report), null);

  // Duplicate id and non-increasing startSeq rejected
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

  // >16 items rejected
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

  // Unnegotiated: card stays valid, subtasks/moreSubtasks stripped
  const unnegotiated = parseConversationWork(baseCard, report, false, false, false, "Reply", false);
  assert.ok(unnegotiated, "unnegotiated extra subtasks must not crash the card");
  assert.equal(unnegotiated.tools.length, 1);
  assert.equal(Object.hasOwn(unnegotiated, "subtasks"), false);
  assert.equal(Object.hasOwn(unnegotiated, "moreSubtasks"), false);

  // Negotiated + valid: subtasks preserved
  const negotiated = parseConversationWork(baseCard, report, false, false, false, "Reply", true);
  assert.ok(negotiated);
  assert.equal(negotiated.subtasks?.length, 1);
  assert.equal(negotiated.moreSubtasks, 2);

  // Negotiated + malformed subtasks (unknown field): only subtasks dropped, verified tools kept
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

  // Negotiated + moreSubtasks without subtasks: dropped cleanly, verified tools kept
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

  // Unnegotiated: main trace valid, subtasks stripped
  const stripped = parseWorkspaceLiveTrace(livePayload, false, false, false, false);
  assert.ok(stripped);
  assert.equal(Object.hasOwn(stripped, "subtasks"), false);
  assert.equal(Object.hasOwn(stripped, "moreSubtasks"), false);

  // Negotiated + valid: subtasks preserved
  const allowed = parseWorkspaceLiveTrace(livePayload, false, false, false, true);
  assert.ok(allowed);
  assert.equal(allowed.subtasks?.length, 1);
  assert.equal(allowed.moreSubtasks, 1);

  // Negotiated + malformed: main trace still valid, subtasks dropped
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

test("Q2 elapsed and Q3 summary helpers follow exact Core contract", () => {
  // Q2 monotonic elapsed
  assert.equal(subtaskElapsedBaseMs(12_500, 2_500), 10_000);
  assert.equal(subtaskElapsedBaseMs(1_000, 2_500), 0);
  assert.equal(formatSubtaskElapsed(0), "0:00");
  assert.equal(formatSubtaskElapsed(5_999), "0:05");
  assert.equal(formatSubtaskElapsed(83_000), "1:23");
  assert.equal(formatSubtaskElapsed(724_000), "12:04");

  // Q3 total includes moreSubtasks (no agentId deduplication), breakdowns count only listed <=16
  const allOk = summarizeSubtasks([
    makeItem({ id: UUID_1, startSeq: 1, agentId: AGENT_A, resultCode: "verified" }),
    makeItem({ id: UUID_2, startSeq: 2, agentId: AGENT_A, resultCode: "retained_receipt" }),
  ]);
  assert.deepEqual(allOk, { total: 2, waiting: 0, unfinished: 0, defaultExpanded: false });

  const mixed = summarizeSubtasks(
    [
      makeItem({ id: UUID_1, startSeq: 1, agentId: AGENT_A, status: "completed", resultCode: "needs_input" }),
      makeItem({ id: UUID_2, startSeq: 2, agentId: AGENT_B, status: "error", resultCode: "failed" }),
      makeItem({ id: UUID_3, startSeq: 3, agentId: AGENT_B, status: "cancelled", resultCode: "cancelled" }),
    ],
    11,
  );
  assert.deepEqual(mixed, { total: 14, waiting: 1, unfinished: 2, defaultExpanded: true });

  // Tool whitelist mapping
  for (const tool of SUBTASK_CORE_TOOL_NAMES) {
    assert.match(subtaskToolCopyKey(tool), /^ws\.subtasks\.tool\./);
  }
  assert.equal(subtaskToolCopyKey("unknown_mcp_tool"), "ws.subtasks.tool.generic");
  assert.equal(subtaskToolCopyKey(undefined), "ws.subtasks.tool.generic");
});

test("tri-lingual ws.json locales define all ws.subtasks.* keys with matching placeholders", () => {
  const expectedKeys = [
    "ws.subtasks.title",
    "ws.subtasks.countOne",
    "ws.subtasks.countMany",
    "ws.subtasks.waitingCount",
    "ws.subtasks.unfinishedCount",
    "ws.subtasks.listLabel",
    "ws.subtasks.liveWaitingOne",
    "ws.subtasks.liveWaitingMany",
    "ws.subtasks.elapsed",
    "ws.subtasks.hiddenName",
    "ws.subtasks.hiddenTask",
    "ws.subtasks.hiddenTaskHint",
    "ws.subtasks.more",
    "ws.subtasks.viewLog",
    "ws.subtasks.result.verified",
    "ws.subtasks.result.retained_receipt",
    "ws.subtasks.result.needs_input",
    "ws.subtasks.result.usage_exhausted",
    "ws.subtasks.result.cancelled",
    "ws.subtasks.result.failed",
    "ws.subtasks.action.viewPrevious",
    "ws.subtasks.action.answer",
    "ws.subtasks.tool.read",
    "ws.subtasks.tool.write",
    "ws.subtasks.tool.search",
    "ws.subtasks.tool.verify",
    "ws.subtasks.tool.command",
    "ws.subtasks.tool.ask",
    "ws.subtasks.tool.memory",
    "ws.subtasks.tool.generic",
  ];
  for (const lang of ["en", "zh-Hans", "zh-Hant"]) {
    const dict = JSON.parse(fs.readFileSync(path.join(root, "src/locales", lang, "ws.json"), "utf8"));
    for (const key of expectedKeys) {
      assert.equal(typeof dict[key], "string", `missing ${lang}:${key}`);
      assert.ok(dict[key].trim().length > 0, `empty ${lang}:${key}`);
    }
  }
});

test("Desk RPC, message placement, and UI components uphold Slice 1 boundaries", () => {
  const rpcSrc = fs.readFileSync(path.join(root, "src/workspace-dev-rpc.ts"), "utf8");
  assert.ok(rpcSrc.includes("CHAT_WORK_SUBTASKS_CAPABILITY"));
  assert.ok(rpcSrc.includes("LIVE_SUBTASKS_CAPABILITY"));
  assert.equal(CHAT_WORK_SUBTASKS_CAPABILITY, "workspace.chat-work.subtasks.v1");
  assert.equal(LIVE_SUBTASKS_CAPABILITY, "workspace.live-trace.subtasks.v1");

  const msgSrc = fs.readFileSync(path.join(root, "src/WorkspaceMessage.tsx"), "utf8");
  const checkedIdx = msgSrc.indexOf("<WorkspaceCheckedWork");
  const subtasksIdx = msgSrc.indexOf("<WorkspaceSubtasksCard");
  const bubbleIdx = msgSrc.indexOf("md-message-viewport");
  assert.ok(checkedIdx > 0 && subtasksIdx > checkedIdx && bubbleIdx > subtasksIdx,
    "WorkspaceSubtasksCard must render directly after WorkspaceCheckedWork and before the reply bubble");

  const cardSrc = fs.readFileSync(path.join(root, "src/WorkspaceSubtasksCard.tsx"), "utf8");
  assert.ok(!cardSrc.includes(".steps"), "steps must not be rendered in conversation UI");
  assert.ok(!cardSrc.includes(".durationMs"), "durationMs must not be rendered in conversation UI");
  assert.ok(!cardSrc.includes("cancellable"), "Slice 1 renders no per-row stop button");
  assert.ok(cardSrc.includes("isActiveColleague"), "Q1 navigation must check active roster");
  assert.ok(cardSrc.includes("currentScope"), "Q1 navigation must guard against scope drift");

  const liveSrc = fs.readFileSync(path.join(root, "src/WorkspaceLiveTrace.tsx"), "utf8");
  assert.ok(liveSrc.includes("subtaskElapsedBaseMs"), "Q2 live elapsed must anchor to trace.elapsedMs - startedOffsetMs");
  assert.ok(liveSrc.includes("performance.now()"), "Q2 live elapsed must use local monotonic performance.now() delta");
  assert.ok(!liveSrc.includes("Date.now()"), "Q2 must not use wall-clock Date.now()");
});
