import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import ts from "typescript";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { BASELINE, SCENARIOS, recordSettingsRpc, settingsModelCalls } from "./support/settings-rpc-scenarios.mjs";

/**
 * S4b (settings IA audit): the Settings cleanup S0–S4 and the engine Check must send the same Core calls, with the same
 * parameters, as before the cleanup. The fixture was recorded on integrate fa844bf (before S0) with the same scenarios.
 */
const fixture = JSON.parse(readFileSync(new URL("./fixtures/settings-rpc-baseline.json", import.meta.url), "utf8"));
const read = file => { const url = new URL(`../src/${file}`, import.meta.url); return existsSync(url) ? readFileSync(url, "utf8") : null; };

/** Calls the cleanup added on purpose, by model method, each with its reason. Anything else new fails. */
const ADDED = {
  changeConnection: "A: select the confirmed deletion successor or undo the last confirmed switch, with the same guarded select RPC.",
  getSnapshot: "Settings interaction: read the local snapshot after an explicit reload of an unknown save; this getter sends no RPC",
  supportsDefaultRuntime: "S1b/G1: the per-workspace default engine is shown only when Core advertises workspace.default-runtime.v1",
  defaultRuntime: "S1b/G1: read the per-workspace default engine (Core contract 2026-11-13)",
  saveDefaultRuntime: "S1b/G1: save it with the optimistic lock (value.revision)",
  saveConnectionForProbe: "G1: the explicit Save and check action obtains a fresh saved-row scope before a network probe.",
  probeConnection: "G1: only the user-approved saved-row scope may dispatch one model verification through Core.",
  supportsConnectionResponses: "G7: read the negotiated Responses capability locally before showing the official presets.",
  supportsConnectionProbe: "G1: show the manual saved-connection test only when Core advertises workspace.connection-probe.v1.",
  supportsConnectionModels: "#98: Pi can be checked only when Core lists connection models",
  supportsReasoningSummary: "Read the main chat connection's negotiated public summary capability before exposing the device setting.",
  setReasoningSummary: "Persist only a local preference and send the user's explicit boolean choice to the main chat connection.",
  supportsLiveTrace: "The Appearance page reads the negotiated workspace.live-trace.v1 capability locally to show the Live Trace preference.",
  listRuntimeModels: "#98 (DESIGN 2.1.2 §11.4): the user-pressed «Check» on an enabled engine",
  listConnectionModels: "#98 Pi Check; Settings explicit model-catalog read for a saved connection, no write or extra request fields",
};
const method = call => call.match(/^[\w.]+?\.(\w+)\(/)[1];

test("the fixture is the recorded baseline for the current scenario list", () => {
  assert.equal(fixture.baseline, BASELINE);
  assert.deepEqual(fixture.rpc.map(row => row.name), SCENARIOS.map(([name]) => name));
  assert.ok(fixture.rpc.every(row => row.calls.length > 0), "every operation reaches Core in the scenario, so the comparison means something");
});

test("every Settings operation sends the same Core methods with the same parameters as before the cleanup", async () => {
  const current = await recordSettingsRpc(WorkspaceDevModel);
  for (const [index, row] of fixture.rpc.entries()) assert.deepEqual(current[index].calls, row.calls, row.name);
  assert.deepEqual(current.map(row => row.outcome), fixture.rpc.map(row => row.outcome), "replies are handled the same way");
});

test("the Settings screens still make every model call they made before; new calls are only the listed, intended ones", () => {
  const now = settingsModelCalls(ts, read);
  // The transferred boot check now carries a patch so a local fallback preference
  // cannot overwrite the live Core's newer settings.
  assert.ok(fixture.modelCalls.includes("model.saveUpdatePreferences(value)"));
  const changedSignatures = {
    "model.saveUpdatePreferences(value)": "model.saveUpdatePreferences(value, patch)",
    // The same select/delete calls use the catalog confirmed in the dialog, not a fresh unconfirmed revision.
    "model.changeConnection(connection.id)": "model.changeConnection(row.id, false, snapshot)",
    "model.changeConnection(confirmDelete.id, true)": "model.changeConnection(confirmDelete.id, true, expected)",
  };
  const before = fixture.modelCalls.map(call => changedSignatures[call] ?? call);
  assert.deepEqual(before.filter(call => !now.includes(call)), [], "no baseline call was dropped or changed its arguments");
  const added = now.filter(call => !before.includes(call));
  assert.deepEqual(added.filter(call => !ADDED[method(call)]), [], "unexplained new model calls");
  for (const call of added) assert.ok(ADDED[method(call)].length > 20, call);
});

test("calls added after the baseline keep their exact contract shape (review of #99, L3)", async () => {
  const calls = [];
  let liveTrace = false;
  const model = new WorkspaceDevModel({ supportsCapability: name => name === "workspace.live-trace.v1"
    ? liveTrace : ["workspace.default-runtime.v1", "workspace.connection-models.v1"].includes(name), async request(method, params) {
    calls.push({ method, params: JSON.parse(JSON.stringify(params ?? {})) });
    if (method === "workspace.list") return { revision: 1, syntheticOnly: false, executionMode: "workspace", activeWorkspaceId: "A", workspaces: [{ workspaceId: "A", active: true }] };
    if (method === "workspace.select" || method === "workspace.snapshot") return { workspaceId: "A", resourceGeneration: "generation-A", label: "A", syntheticOnly: false, executionMode: "workspace", selectedAgentId: "main", approvals: [],
      agents: [{ agentId: "main", kind: "main", state: "active", identity: { displayName: "Hara" }, runtime: { id: "pi", label: "Pi", available: true } }], connections: { revision: 1, defaultConnectionId: "conn-1", connections: [] }, conversation: { history: [], state: "idle" } };
    if (method.startsWith("workspace.defaultRuntime.")) return { schemaVersion: 1, workspaceId: "A", defaultRuntimeId: params.defaultRuntimeId ?? null, revision: 3, readOnly: false, recovered: false };
    if (method === "workspace.connection.listModels") return { connectionId: params.connectionId, source: "live", revision: 1, selectedModelId: null, models: [] };
    return { runtimeId: params.runtimeId, revision: 1, selectedModelId: null, models: [] };
  } }, () => "request", false, "workspace");
  await model.selectWorkspace("A"); calls.length = 0;
  assert.equal(model.supportsLiveTrace(), false);
  liveTrace = true;
  assert.equal(model.supportsLiveTrace(), true);
  assert.deepEqual(calls, [], "the Appearance capability check sends no RPC");
  await model.defaultRuntime("A", "generation-A");
  await model.saveDefaultRuntime("codex", 3, "A", "generation-A");
  await model.saveDefaultRuntime(null, 3, "A", "generation-A");
  await model.listRuntimeModels("codex").catch(() => {});
  await model.listConnectionModels("main", "conn-1");
  const scope = { workspaceId: "A", expectedGeneration: "generation-A" };
  assert.deepEqual(calls.filter(call => call.method !== "workspace.snapshot"), [
    { method: "workspace.defaultRuntime.get", params: scope },
    { method: "workspace.defaultRuntime.set", params: { expectedRevision: 3, defaultRuntimeId: "codex", ...scope } },
    { method: "workspace.defaultRuntime.set", params: { expectedRevision: 3, defaultRuntimeId: null, ...scope } },
    { method: "workspace.runtime.listModels", params: { runtimeId: "codex", ...scope } },
    { method: "workspace.connection.listModels", params: { agentId: "main", connectionId: "conn-1", ...scope } }]);
});

test("a boot check's preference patch preserves live Core scheduling and snooze", async () => {
  const calls = [];
  const currentUpdates = { autoCheck: false, lastChecked: 1, skippedVersion: "2.0.0", snooze: { version: "2.1.0", until: 999 } };
  const model = new WorkspaceDevModel({ async request(method, params) {
    calls.push({ method, params });
    if (method === "workspace.preferences.get") return { theme: "system", revision: 12, updates: currentUpdates };
    return {};
  } }, () => "request", false, "workspace");
  await model.saveUpdatePreferences({ autoCheck: true, lastChecked: 9, skippedVersion: null, snooze: null }, { lastChecked: 9 });
  assert.deepEqual(calls[1], { method: "workspace.preferences.set", params: { theme: "system", expectedRevision: 12,
    updates: { ...currentUpdates, lastChecked: 9 } } });
});
