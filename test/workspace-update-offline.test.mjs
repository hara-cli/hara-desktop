import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { WorkspaceViewError } from "../src/workspace-dev-errors.ts";
import { WorkspaceUpdater, updateDefaults } from "../src/workspace-updater-state.ts";
import { createEngineFreeUpdater, engineUnreachable, LOCAL_UPDATE_PREFERENCES_KEY, prepareWorkspaceUpdate, readLocalUpdatePreferences, withEngineOffline } from "../src/workspace-update-offline.ts";

// HARA-FB-001698: Windows 1.0.3–1.2.1 could not install a fix because every install path needed the engine.
function memoryStorage(initial = {}) { const map = new Map(Object.entries(initial)); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); }, map }; }
function fixture({ stopped = true, storage = memoryStorage() } = {}) {
  let installs = 0, restarts = 0, stops = 0;
  const handle = { version: "1.2.2", body: "", async close() {}, async download(progress) { progress({ event: "Started", data: { contentLength: 10 } }); progress({ event: "Finished" }); }, async install() { installs++; } };
  const controller = createEngineFreeUpdater({ check: async () => handle, engineStopped: async () => { stops++; if (stopped instanceof Error) throw stopped; return stopped; },
    prepare: async () => { if (stopped !== true) throw new Error("offline lease refused"); return { release: async () => {} }; },
    restart: async () => { restarts++; }, storage, error: () => "ws.updates.networkFailed", now: () => 0 });
  return { controller, storage, counts: () => ({ installs, restarts, stops }) };
}

test("the startup-failure updater checks, verifies and installs with no engine RPC when no engine runs", async () => {
  const f = fixture(); try {
    await f.controller.start(); assert.equal(f.controller.getSnapshot().preferences.autoCheck, true, "missing local preferences keep automatic checks on");
    await f.controller.check(false); assert.equal(f.controller.getSnapshot().phase, "available"); assert.equal(f.controller.getSnapshot().notice, true);
    await f.controller.download(); assert.equal(f.controller.getSnapshot().phase, "ready");
    await f.controller.restart(); assert.equal(f.counts().installs, 1); assert.equal(f.counts().restarts, 1); assert.ok(f.counts().stops >= 1, "native stop check consulted");
    assert.equal(JSON.parse(f.storage.map.get(LOCAL_UPDATE_PREFERENCES_KEY)).lastChecked, 0);
  } finally { f.controller.dispose(); }
});

test("a possibly running engine, or an unanswerable native check, keeps the install refused", async () => {
  for (const stopped of [false, new Error("native bridge unavailable")]) {
    const f = fixture({ stopped }); try {
      await f.controller.check(); await f.controller.download(); await f.controller.restart();
      assert.equal(f.counts().installs, 0); assert.equal(f.counts().restarts, 0); assert.equal(f.controller.getSnapshot().installing, false);
    } finally { f.controller.dispose(); }
  }
});

test("local preferences are validated and a user's choice to turn checks off is kept", () => {
  assert.deepEqual(readLocalUpdatePreferences(null), updateDefaults());
  assert.deepEqual(readLocalUpdatePreferences(memoryStorage({ [LOCAL_UPDATE_PREFERENCES_KEY]: "{not json" })), updateDefaults());
  assert.deepEqual(readLocalUpdatePreferences(memoryStorage({ [LOCAL_UPDATE_PREFERENCES_KEY]: JSON.stringify({ autoCheck: false, lastChecked: 5, skippedVersion: "../x", snooze: { version: "1.2.2", until: 9 } }) })),
    { autoCheck: false, lastChecked: 5, skippedVersion: null, snooze: { version: "1.2.2", until: 9 } });
});

test("only an unreachable engine that Desktop shows stopped bypasses the engine's idle lease", async () => {
  const lost = new WorkspaceViewError("ws.rpc.notConnected"), busy = new Error("fixture task won the admission race");
  assert.equal(engineUnreachable(lost), true); assert.equal(engineUnreachable(new WorkspaceViewError("ws.rpc.transportLost")), true); assert.equal(engineUnreachable(busy), false);
  assert.deepEqual(await withEngineOffline(async () => { throw lost; }, { id: "" }, async () => true), { id: "" });
  await assert.rejects(withEngineOffline(async () => { throw lost; }, { id: "" }, async () => false), lost);
  await assert.rejects(withEngineOffline(async () => { throw lost; }, { id: "" }, async () => { throw new Error("bridge"); }), lost);
  await assert.rejects(withEngineOffline(async () => { throw busy; }, { id: "" }, async () => true), busy, "a live engine's refusal is never bypassed");
  assert.deepEqual(await withEngineOffline(async () => ({ id: "lease" }), { id: "" }, async () => { throw new Error("not consulted"); }), { id: "lease" });
});

test("the startup-failure screen and the connected updater are wired to the engine-free paths", () => {
  const local = readFileSync(new URL("../src/WorkspaceLocalDev.tsx", import.meta.url), "utf8");
  assert.match(local, /<WorkspaceBoot view=\{view\}[^]*update=\{<WorkspaceBootUpdate controller=\{updates\.controller\}/);
  const updates = readFileSync(new URL("../src/WorkspaceSoftwareUpdate.tsx", import.meta.url), "utf8");
  assert.match(updates, /withEngineOffline\(\(\) => model\.activity\(\), \{ running: 0 \}, engineStopped\)/);
  assert.match(updates, /prepareWorkspaceUpdate\(getStartup, async model =>/);
  assert.match(updates, /invoke<number>\("workspace_prepare_offline_update"\)/);
  assert.match(updates, /invoke<void>\("workspace_release_offline_update", \{ id \}\)/);
  assert.match(local, /if \(!updates\.controller\.getSnapshot\(\)\.installing\) void startup\.start\(\)/);
  assert.match(updates, /invoke<boolean>\("workspace_engine_stopped"\)/);
  assert.match(readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8"), /desktop_restart_for_update,\n\s+workspace_engine_stopped,/);
});

function leaseFixture(getStartup, prepareOnline, prepareOffline) {
  const calls = { install: 0, restart: 0, release: 0 };
  const lease = { release: async () => { calls.release++; } };
  let allowInstall;
  const controller = new WorkspaceUpdater({
    check: async () => ({ version: "1.3.2", close: async () => {}, download: async () => {},
      install: async () => { calls.install++; await allowInstall; } }),
    load: async () => updateDefaults(), save: async () => {}, activity: async () => ({ running: 0 }),
    prepare: () => prepareWorkspaceUpdate(getStartup, prepareOnline, () => prepareOffline(lease)),
    restart: async () => { calls.restart++; }, error: () => "fixture",
  });
  return { controller, calls, pauseInstall: promise => { allowInstall = promise; } };
}

test("a delayed offline reply is released and cannot install after Core owner changes", async () => {
  let startup = { phase: "failed", model: null }, giveLease;
  const f = leaseFixture(() => startup, async () => { throw new Error("wrong owner"); },
    lease => new Promise(resolve => { giveLease = () => resolve(lease); }));
  try {
    await f.controller.check(); await f.controller.download();
    const retry = f.controller.restart();
    assert.equal(f.controller.getSnapshot().installing, true, "reconnect is blocked during preparation");
    await Promise.resolve();
    startup = { phase: "ready", model: {} };
    giveLease();
    await retry;
    assert.deepEqual(f.calls, { install: 0, restart: 0, release: 1 });
    assert.equal(f.controller.getSnapshot().installing, false);
    await f.controller.restart();
    assert.deepEqual(f.calls, { install: 0, restart: 0, release: 1 }, "new Core refusal cannot reuse offline proof");
  } finally { f.controller.dispose(); }
});

test("an installation holds the active lease and reconnect gate until installer settles", async () => {
  async function settle() { await new Promise(resolve => setImmediate(resolve)); }
  const startup = { phase: "failed", model: null };
  const f = leaseFixture(() => startup, async () => { throw new Error("wrong owner"); }, async lease => lease);
  let finish;
  f.pauseInstall(new Promise(resolve => { finish = resolve; }));
  try {
    await f.controller.check(); await f.controller.download();
    const pending = f.controller.restart();
    await settle();
    assert.equal(f.controller.getSnapshot().installing, true);
    await f.controller.restart();
    assert.deepEqual(f.calls, { install: 1, restart: 0, release: 0 });
    finish(); await pending;
    assert.equal(f.controller.getSnapshot().installing, false);
    assert.deepEqual(f.calls, { install: 1, restart: 1, release: 1 });
  } finally { f.controller.dispose(); }
});
