import test from "node:test";
import assert from "node:assert/strict";
import { WorkspaceUpdater, UPDATE_INTERVAL, updateDefaults, shouldNotify, newerVersion, hasUpdateAttention } from "../src/workspace-updater-state.ts";
function fixture(extra = {}) {
  let now = 0, current = updateDefaults(), checks = 0, installs = 0, restarts = 0, prepares = 0, running = 0, downloads = 0, closes = 0;
  const handle = { version: "0.1.189", body: "Fixture notes", async close() { closes++; }, async download(progress) { downloads++; progress({ event: "Started", data: { contentLength: 100 } }); progress({ event: "Progress", data: { chunkLength: 100 } }); progress({ event: "Finished" }); }, async install() { installs++; } };
  const controller = new WorkspaceUpdater({ load: async () => current, save: async value => { current = structuredClone(value); }, check: async () => { checks++; return handle; },
    activity: async () => ({ running }), prepare: async () => { prepares++; if (running) throw new Error("fixture busy"); return { release: async () => {} }; }, restart: async () => { restarts++; }, error: () => "安全的更新失败提示", now: () => now, ...extra });
  return { controller, handle, clock(value) { now = value; }, busy(value) { running = value; }, counts: () => ({ checks, installs, restarts, prepares, downloads, closes }), preferences: () => current };
}
test("automatic check waits 30 seconds, uses six-hour cadence and catches up after sleep without duplicate requests", async () => {
  const f = fixture(); try { await f.controller.start(); f.clock(29999); await f.controller.wake(); assert.equal(f.counts().checks, 0);
    f.clock(30000); await Promise.all([f.controller.wake(), f.controller.wake()]); assert.equal(f.counts().checks, 1);
    f.clock(30000 + UPDATE_INTERVAL - 1); await f.controller.wake(); assert.equal(f.counts().checks, 1);
    f.clock(30000 + UPDATE_INTERVAL * 2); await f.controller.wake(); assert.equal(f.counts().checks, 2);
    await f.controller.setAutoCheck(false); f.clock(UPDATE_INTERVAL * 9); await f.controller.wake(); assert.equal(f.counts().checks, 2);
    await f.controller.check(true); assert.equal(f.counts().checks, 3);
  } finally { f.controller.dispose(); }
});
test("snooze is 24 hours, skip persists until a higher version and manual check still shows skipped versions", async () => {
  const f = fixture(); try { await f.controller.check(); await f.controller.later(); assert.equal(f.preferences().snooze.until, 86400000);
    await f.controller.check(false); assert.equal(f.controller.getSnapshot().notice, false);
    f.clock(86400001); await f.controller.check(false); assert.equal(f.controller.getSnapshot().notice, true);
    await f.controller.skip(); await f.controller.check(false); assert.equal(f.controller.getSnapshot().notice, false); assert.equal(hasUpdateAttention(f.controller.getSnapshot()), false);
    await f.controller.check(true); assert.equal(f.controller.getSnapshot().notice, true);
    assert.equal(shouldNotify("0.1.190", f.preferences(), 86400001), true); assert.equal(shouldNotify("0.1.188", f.preferences(), 86400001), false);
    assert.equal(newerVersion("0.1.189-rc.10", "0.1.189-rc.2"), true); assert.equal(newerVersion("0.1.189", "0.1.189-rc.2"), true);
  } finally { f.controller.dispose(); }
});
test("download and signature completion are separate from installation; work in any Workspace blocks restart", async () => {
  const f = fixture(); try {
    await f.controller.check(); f.busy(2); await Promise.all([f.controller.download(), f.controller.download()]);
    assert.equal(f.counts().downloads, 1); assert.equal(f.controller.getSnapshot().phase, "ready"); assert.equal(f.counts().installs, 0); assert.equal(f.counts().restarts, 0);
    await f.controller.restart(); assert.equal(f.counts().prepares, 0); assert.equal(f.counts().installs, 0); assert.equal(f.controller.getSnapshot().message, "ws.updates.restartBusy");
    f.busy(0); await f.controller.restart(); assert.equal(f.counts().installs, 1); assert.equal(f.counts().restarts, 1); assert.equal(f.counts().prepares, 1);
  } finally { f.controller.dispose(); }
});
test("Finished event cannot claim signature validation or installation after signature failure", async () => {
  const f = fixture(); f.handle.download = async progress => { progress({ event: "Finished" }); assert.equal(f.controller.getSnapshot().phase, "downloading"); throw new Error("fixture invalid signature"); };
  try { await f.controller.check(); await f.controller.download(); assert.equal(f.controller.getSnapshot().phase, "error"); await f.controller.restart(); assert.equal(f.counts().installs, 0); assert.equal(f.counts().restarts, 0); }
  finally { f.controller.dispose(); }
});
test("automatic failures are visible and actionable without an automatic retry", async () => {
  let calls = 0; const f = fixture({ check: async () => { calls++; throw new Error("fixture network unavailable"); } });
  try { await f.controller.start(); f.clock(30000); await f.controller.wake(); assert.equal(f.controller.getSnapshot().phase, "error"); assert.equal(f.controller.getSnapshot().notice, true);
    assert.equal(f.controller.getSnapshot().failure, "automatic");
    f.controller.hideNotice();
    f.clock(31000); await f.controller.wake(); assert.equal(calls, 1); await f.controller.check(); assert.equal(calls, 2);
  } finally { f.controller.dispose(); }
});
test("StrictMode cleanup/restart ignores the first delayed load and does not schedule duplicate owners", async () => {
  const loads = []; const f = fixture({ load: () => new Promise(resolve => loads.push(resolve)) });
  try { const first = f.controller.start(); f.controller.dispose(); const second = f.controller.start();
    loads[0]({ ...updateDefaults(), autoCheck: false }); await first;
    loads[1](updateDefaults()); await second; f.clock(30000); await f.controller.wake(); assert.equal(f.counts().checks, 1);
  } finally { f.controller.dispose(); }
});
test("an atomic host prepare refusal also blocks install when work starts after the visible idle check", async () => {
  const f = fixture({ prepare: async () => { throw new Error("fixture task won the admission race"); } });
  try { await f.controller.check(); await f.controller.download(); await f.controller.restart(); assert.equal(f.counts().installs, 0); assert.equal(f.counts().restarts, 0); assert.equal(f.controller.getSnapshot().installing, false); }
  finally { f.controller.dispose(); }
});

test("a manual check joins the outstanding background request and leaves a fresh success receipt", async () => {
  let resolve, checks = 0;
  const response = new Promise(done => { resolve = done; });
  const f = fixture({ load: async () => ({ ...updateDefaults(), lastChecked: 1000 }),
    check: async () => { checks++; return response; } });
  try {
    await f.controller.start();
    assert.equal(f.controller.getSnapshot().phase, "idle");
    const first = f.controller.check(false);
    assert.equal(f.controller.getSnapshot().phase, "checking");
    assert.equal(f.controller.getSnapshot().notice, false);
    await f.controller.check();
    assert.equal(f.controller.getSnapshot().notice, true);
    f.clock(2500);
    resolve(null);
    await first;
    assert.equal(checks, 1);
    assert.equal(f.controller.getSnapshot().phase, "latest");
    assert.equal(f.controller.getSnapshot().checkedAt, 2500);
    assert.equal(f.controller.getSnapshot().notice, true);
    assert.equal(f.counts().downloads, 0);
  } finally { f.controller.dispose(); }
});

test("signature failure and an empty retry stay in the same notice until dismissed", async () => {
  let request = 0;
  const f = fixture({ check: async () => (++request === 1 ? f.handle : null) });
  f.handle.download = async progress => {
    progress({ event: "Finished" });
    throw new Error("fixture signature verification");
  };
  try {
    await f.controller.check();
    await f.controller.download();
    let view = f.controller.getSnapshot();
    assert.deepEqual([view.phase, view.failure, view.notice], ["error", "download", true]);
    await f.controller.check();
    view = f.controller.getSnapshot();
    assert.deepEqual([view.phase, view.failure, view.notice], ["latest", null, true]);
    f.controller.hideNotice();
    assert.equal(f.controller.getSnapshot().notice, false);
    assert.equal(f.counts().installs, 0);
  } finally { f.controller.dispose(); }
});

test("a late handle from a retired owner is closed once and cannot replace the next receipt", async () => {
  let close = 0, resolve, calls = 0;
  const late = new Promise(done => { resolve = done; });
  const f = fixture({ check: async () => (++calls === 1 ? late : null) });
  const first = f.controller.check();
  try {
    await Promise.resolve();
    f.controller.dispose();
    await f.controller.start();
    f.clock(900);
    await f.controller.check();
    resolve({ ...f.handle, close: async () => { close++; } });
    await first;
    assert.equal(close, 1);
    assert.equal(f.controller.getSnapshot().checkedAt, 900);
    assert.equal(f.controller.getSnapshot().phase, "latest");
  } finally { f.controller.dispose(); }
});

test("a preference-save failure cannot replace the visible check error", async () => {
  const f = fixture({ check: async () => { throw new Error("fixture"); },
    save: async () => { throw new Error("fixture preference write"); } });
  try {
    await f.controller.check();
    const view = f.controller.getSnapshot();
    assert.equal(view.phase, "error");
    assert.equal(view.message, "安全的更新失败提示");
    assert.equal(view.preferenceMessage, "ws.updates.preferencesUnknown");
  } finally { f.controller.dispose(); }
});

test("the initial effect preserves a manually started check and its fresh receipt", async () => {
  let checkComplete, loadComplete, calls = 0;
  const f = fixture({
    check: () => { calls++; return new Promise(resolve => { checkComplete = resolve; }); },
    load: () => new Promise(resolve => { loadComplete = resolve; }),
  });
  try {
    const first = f.controller.check();
    await Promise.resolve();
    assert.equal(calls, 1);
    const start = f.controller.start();
    await f.controller.check();
    assert.equal(calls, 1);
    f.clock(500);
    checkComplete(null);
    await first;
    loadComplete({ ...updateDefaults(), autoCheck: false, lastChecked: 100 });
    await start;
    assert.equal(f.controller.getSnapshot().phase, "latest");
    assert.equal(f.controller.getSnapshot().checkedAt, 500);
    assert.equal(f.controller.getSnapshot().preferences.lastChecked, 500);
    assert.equal(f.controller.getSnapshot().preferences.autoCheck, false);
    f.clock(31000);
    await f.controller.wake();
    assert.equal(calls, 1, "the delayed start must keep the check's six-hour cadence");
    const next = f.controller.check();
    await Promise.resolve();
    assert.equal(calls, 2);
    checkComplete(null);
    await next;
  } finally { f.controller.dispose(); }
});
