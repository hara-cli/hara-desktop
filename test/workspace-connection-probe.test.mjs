import test from "node:test";
import assert from "node:assert/strict";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { CONNECTION_PROBE_CAPABILITY, connectionProbeScope, readConnectionProbe } from "../src/workspace-connection-probe.ts";

const id = "mc_00000000-0000-4000-8000-000000000005";
const generation = "gen_00000000-0000-4000-8000-000000000006";
const checkedAt = "2026-12-02T00:00:00.000Z";
const available = { connectionId: id, revision: 3, connectionRevision: 2, credentialGeneration: generation, checkedAt,
  outcome: { kind: "available" } };
const snapshot = workspaceId => ({
  workspaceId, resourceGeneration: "generation-" + workspaceId, label: workspaceId, selectedAgentId: "main",
  syntheticOnly: false, executionMode: "workspace", agents: [], approvals: [],
  connections: { revision: 3, defaultConnectionId: "other", connections: [
    { id, label: "Fixture", status: "active", defaultModel: "model", keySaved: true, revision: 2, credentialGeneration: generation },
  ] },
  conversation: { history: [], state: "idle" },
});

async function fixture(capability = true) {
  const calls = [];
  const states = { A: snapshot("A"), B: snapshot("B") };
  let finish;
  const model = new WorkspaceDevModel({
    supportsCapability: name => capability && name === CONNECTION_PROBE_CAPABILITY,
    async request(method, params) {
      calls.push({method, params});
      if (method === "workspace.list") return { revision: 1, activeWorkspaceId: "A", syntheticOnly: false, executionMode: "workspace",
        workspaces: ["A", "B"].map(workspaceId => ({ workspaceId, active: true })) };
      if (method === "workspace.connection.probe") return await new Promise(resolve => { finish = resolve; });
      return structuredClone(states[params.workspaceId]);
    },
  }, () => "fixture", false, "workspace");
  await model.selectWorkspace("A");
  calls.length = 0;
  return { model, calls, states, scope: connectionProbeScope(model.getSnapshot().workspace, id), reply: value => finish(value) };
}

test("manual probe binds the saved row and sends one approved RPC without selecting a connection", async () => {
  const { model, calls, scope, reply } = await fixture();
  assert.deepEqual(calls, []);
  const pending = model.probeConnection(scope);
  await assert.rejects(model.probeConnection(scope), { messageKey: "ws.notice.invalidView" });
  reply({ ...available, apiKey: "fixture-secret", outcome: {...available.outcome, message: "fixture-private-upstream"} });
  assert.deepEqual(await pending, { checkedAt, outcome: { kind: "available" } });
  assert.deepEqual(calls, [{ method: "workspace.connection.probe", params: {
    workspaceId: "A", expectedGeneration: "generation-A", connectionId: id, expectedRevision: 3,
    expectedConnectionRevision: 2, expectedCredentialGeneration: generation, approved: true,
  } }]);
  assert.equal(model.getSnapshot().workspace.connections.defaultConnectionId, "other");
});

test("old Core and read-only, incomplete or missing-key rows admit no probe", async () => {
  const { model, calls, scope } = await fixture(false);
  await assert.rejects(model.probeConnection(scope), { messageKey: "ws.notice.invalidView" });
  assert.deepEqual(calls, []);
  for (const flag of ["readOnly", "recovered", "unavailable", "migrationPending"]) {
    const state = snapshot("A");
    state.connections[flag] = true;
    assert.equal(connectionProbeScope(state, id), null);
  }
  for (const row of [{ keySaved: false }, { keyState: "pending" }, { credentialRequired: true }, { revision: undefined }, { credentialGeneration: undefined }]) {
    const state = snapshot("A");
    Object.assign(state.connections.connections[0], row);
    assert.equal(connectionProbeScope(state, id), null);
  }
});

test("late results are rejected after view, generation, catalog, row or key drift", async () => {
  const changes = [
    state => { state.resourceGeneration = "new-resource"; },
    state => { state.connections.revision++; },
    state => { state.connections.connections[0].revision++; state.connections.connections[0].defaultModel = "new-model"; },
    state => { state.connections.connections[0].credentialGeneration += "-new"; },
  ];
  for (const change of changes) {
    const { model, states, scope, reply } = await fixture();
    const pending = model.probeConnection(scope);
    const rejected = assert.rejects(pending, { messageKey: "ws.notice.scopeChanged" });
    change(states.A);
    await model.refresh();
    reply(available);
    await rejected;
  }
  const { model, scope, reply } = await fixture();
  const pending = model.probeConnection(scope);
  const rejected = assert.rejects(pending, { messageKey: "ws.notice.scopeChanged" });
  await model.selectWorkspace("B");
  await model.selectWorkspace("A");
  reply(available);
  await rejected;
});

test("only a matching receipt with a valid time and closed outcome reaches the row", () => {
  const scope = connectionProbeScope(snapshot("A"), id);
  for (const changed of [
    { connectionId: "other" }, { revision: 2 }, { connectionRevision: 3 }, { credentialGeneration: "other" },
    { checkedAt: "tomorrow" }, { checkedAt: "2026-02-31T00:00:00Z" },
    { outcome: { kind: "raw", message: "private" } },
    { outcome: { kind: "model_unavailable", httpStatus: 500, retryable: false } },
    { outcome: { kind: "auth", httpStatus: "403", retryable: false } },
  ]) assert.equal(readConnectionProbe({ ...available, ...changed }, scope), null);
  for (const outcome of [
    { kind: "model_unavailable", httpStatus: 404, retryable: false },
    { kind: "billing", httpStatus: 429, retryable: false },
    { kind: "auth", httpStatus: 403, retryable: false },
    { kind: "timeout", httpStatus: null, retryable: true },
    { kind: "rate_limited", httpStatus: 429, retryable: true, retryAfterMs: 500 },
  ]) assert.deepEqual(readConnectionProbe({ ...available, outcome: {...outcome, detail: "private"} }, scope), { checkedAt, outcome });
});
