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
    { id, label: "Fixture", status: "active", defaultModel: "model", provider: "openai", baseURL: "https://example.invalid/v1",
      keySaved: true, revision: 2, credentialGeneration: generation },
  ] },
  conversation: { history: [], state: "idle" },
});

async function fixture(capability = true) {
  const calls = [];
  const writes = {};
  const states = { A: snapshot("A"), B: snapshot("B") };
  let finish;
  const model = new WorkspaceDevModel({
    supportsCapability: name => capability && name === CONNECTION_PROBE_CAPABILITY,
    async request(method, params) {
      calls.push({method, params});
      if (writes[method]) return writes[method](params);
      if (method === "workspace.list") return { revision: 1, activeWorkspaceId: "A", syntheticOnly: false, executionMode: "workspace",
        workspaces: ["A", "B"].map(workspaceId => ({ workspaceId, active: true })) };
      if (method === "workspace.connection.probe") return await new Promise(resolve => { finish = resolve; });
      return structuredClone(states[params.workspaceId]);
    },
  }, () => "fixture", false, "workspace");
  await model.selectWorkspace("A");
  calls.length = 0;
  return { model, calls, states, writes, scope: connectionProbeScope(model.getSnapshot().workspace, id), reply: value => finish(value) };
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

const draft = { label: "Fixture", provider: "openai", baseURL: "https://example.invalid/v1", defaultModel: "model", apiKey: "synthetic-only" };
const newId = "mc_00000000-0000-4000-8000-000000000008";
const newGeneration = "gen_00000000-0000-4000-8000-000000000009";

test("save and check uses the returned new ID even with identical labels and a different current row", async () => {
  const { model, states, writes, calls, reply } = await fixture();
  states.A.connections.defaultConnectionId = id;
  writes["workspace.connection.add"] = () => {
    states.A.connections.revision++;
    states.A.connections.connections.push({ ...states.A.connections.connections[0], id: newId, revision: 1,
      credentialGeneration: newGeneration });
    return { configured: true, connectionId: newId };
  };
  const saved = await model.saveConnectionForProbe(draft);
  assert.ok(saved?.probeScope);
  assert.deepEqual(calls.map(call => call.method), ["workspace.connection.add", "workspace.snapshot"]);
  const pending = model.probeConnection(saved.probeScope);
  assert.deepEqual(calls.at(-1).params, { workspaceId: "A", expectedGeneration: "generation-A", connectionId: newId,
    expectedRevision: 4, expectedConnectionRevision: 1, expectedCredentialGeneration: newGeneration, approved: true });
  reply({ ...available, connectionId: newId, revision: 4, connectionRevision: 1, credentialGeneration: newGeneration,
    outcome: { kind: "auth", httpStatus: 403, retryable: false } });
  assert.equal((await pending).outcome.kind, "auth");
  assert.equal(model.getSnapshot().workspace.connections.defaultConnectionId, id);
  assert.ok(model.getSnapshot().workspace.connections.connections.some(row => row.id === newId));
  assert.deepEqual(calls.map(call => call.method), ["workspace.connection.add", "workspace.snapshot", "workspace.connection.probe"]);
});

test("an ambiguous, missing or concurrently edited add receipt never creates a probe scope", async () => {
  for (const [ack, revision, expected] of [[{ configured: true }, 1, {probeScope: null}],
    [{ configured: false, connectionId: newId }, 1, null],
    [{ configured: true, connectionId: id }, 1, {probeScope: null}],
    [{ configured: true, connectionId: newId }, 2, {probeScope: null}]]) {
    const { model, states, writes, calls } = await fixture();
    writes["workspace.connection.add"] = () => {
      states.A.connections.revision++;
      states.A.connections.connections.push({ ...states.A.connections.connections[0], id: newId, revision,
        credentialGeneration: newGeneration });
      return ack;
    };
    assert.deepEqual(await model.saveConnectionForProbe(draft), expected);
    assert.equal(calls.filter(call => call.method === "workspace.connection.probe").length, 0);
  }
});

test("edit must read back the new row revision and credential generation", async () => {
  for (const [changeKeyGeneration, apiKey, expected] of [[false, draft.apiKey, null], [true, draft.apiKey, newGeneration], [false, "", generation]]) {
    const { model, states, writes, calls } = await fixture();
    writes["workspace.connection.edit"] = () => {
      const row = states.A.connections.connections[0];
      states.A.connections.revision++;
      row.revision++;
      if (changeKeyGeneration) row.credentialGeneration = newGeneration;
      return { edited: true };
    };
    const saved = await model.saveConnectionForProbe({...draft, apiKey}, id);
    assert.equal(saved?.probeScope?.credentialGeneration ?? null, expected);
    assert.deepEqual(calls.map(call => call.method), ["workspace.connection.edit", "workspace.snapshot"]);
  }
});

test("a rotating save accepts its own cleanup revision, but does not check another client's saved model", async () => {
  for (const interveningEdit of [false, true]) {
    const { model, states, writes, calls } = await fixture();
    const edit = { ...draft, baseURL: "https://new-endpoint.invalid/v1", defaultModel: "requested" };
    writes["workspace.connection.edit"] = () => {
      Object.assign(states.A.connections.connections[0], {
        baseURL: edit.baseURL, defaultModel: interveningEdit ? "other-client-model" : edit.defaultModel,
        revision: 3, credentialGeneration: newGeneration,
      });
      // One write saves the new binding, one clears retired Key refs. A second client can
      // then change metadata under G8 without bumping the row revision again.
      states.A.connections.revision += interveningEdit ? 3 : 2;
      return { edited: true };
    };
    const result = await model.saveConnectionForProbe(edit, id);
    assert.equal(result?.probeScope?.revision ?? null, interveningEdit ? null : 5);
    assert.equal(calls.filter(call => call.method === "workspace.connection.probe").length, 0);
  }
});

test("G8 metadata edits probe the saved row without rotating the original Key", async () => {
  for (const defaultModel of ["model", "another-model"]) {
    const { model, states, writes, calls, reply } = await fixture();
    const { provider, baseURL } = draft;
    Object.assign(states.A.connections.connections[0], { provider, baseURL });
    await model.refresh();
    calls.length = 0;
    const edit = { ...draft, label: "Renamed", defaultModel, apiKey: "" };
    writes["workspace.connection.edit"] = () => {
      Object.assign(states.A.connections.connections[0], { label: edit.label, defaultModel });
      states.A.connections.revision++;
      return { edited: true };
    };
    const saved = await model.saveConnectionForProbe(edit, id);
    assert.deepEqual(calls.map(call => call.method), ["workspace.connection.edit", "workspace.snapshot"]);
    assert.ok(saved?.probeScope);
    const pending = model.probeConnection(saved.probeScope);
    assert.deepEqual(calls.at(-1).params, { workspaceId: "A", expectedGeneration: "generation-A", connectionId: id,
      expectedRevision: 4, expectedConnectionRevision: 2, expectedCredentialGeneration: generation, approved: true });
    reply({ ...available, revision: 4 });
    assert.equal((await pending).outcome.kind, "available");
  }
});

test("an unchanged row version never admits a probe for an ambiguous save", async () => {
  for (const drift of ["extra-write", "label", "model", "endpoint", "provider", "generation", "key-replacement"]) {
    const { model, states, writes, calls } = await fixture();
    const { provider, baseURL } = draft;
    const row = states.A.connections.connections[0];
    Object.assign(row, { provider, baseURL });
    await model.refresh();
    const edit = { ...draft, label: "Renamed", apiKey: drift === "key-replacement" ? draft.apiKey : "" };
    writes["workspace.connection.edit"] = () => {
      states.A.connections.revision += drift === "extra-write" ? 2 : 1;
      row.label = drift === "label" ? "Concurrent edit" : edit.label;
      if (drift === "model") row.defaultModel = "Other model";
      if (drift === "endpoint") row.baseURL = "https://another.invalid/v1";
      if (drift === "provider") row.provider = "anthropic";
      if (drift === "generation") row.credentialGeneration = newGeneration;
      return { edited: true };
    };
    assert.deepEqual(await model.saveConnectionForProbe(edit, id), { probeScope: null }, drift);
    assert.equal(calls.filter(call => call.method === "workspace.connection.probe").length, 0);
  }
});

test("ordinary saves and lost acknowledgements never start a check", async () => {
  const { model, writes, calls } = await fixture();
  writes["workspace.connection.add"] = () => ({ configured: true, connectionId: newId });
  assert.equal(await model.configureConnection(draft), true);
  writes["workspace.connection.add"] = () => { throw new Error("fixture acknowledgement lost"); };
  assert.equal(await model.saveConnectionForProbe(draft), null);
  assert.equal(calls.filter(call => call.method === "workspace.connection.probe").length, 0);
  assert.equal(calls.filter(call => call.method === "workspace.connection.add").length, 2);
});

test("save and check reads a new snapshot after an earlier refresh completes", async () => {
  const { model, states, writes, calls } = await fixture();
  const stale = structuredClone(states.A);
  let release;
  writes["workspace.snapshot"] = () => new Promise(resolve => { release = () => resolve(stale); });
  const earlier = model.refresh();
  writes["workspace.connection.add"] = () => {
    states.A.connections.revision++;
    states.A.connections.connections.push({ ...states.A.connections.connections[0], id: newId, revision: 1,
      credentialGeneration: newGeneration });
    return { configured: true, connectionId: newId };
  };
  const pending = model.saveConnectionForProbe(draft);
  delete writes["workspace.snapshot"];
  release();
  await earlier;
  assert.equal((await pending)?.probeScope?.connectionId, newId);
  assert.deepEqual(calls.map(call => call.method), ["workspace.snapshot", "workspace.connection.add", "workspace.snapshot"]);
});
