import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";
import { WorkspaceDevConnectionClient } from "../src/workspace-dev-rpc.ts";
import { WorkspaceRpcWaitError } from "../src/workspace-dev-errors.ts";
const original = globalThis.WebSocket;
class Socket extends EventTarget {
  static OPEN = 1; static CONNECTING = 0; static CLOSED = 3; static instances = [];
  readyState = 0; sent = []; closes = 0;
  constructor(url) { super(); this.url = url; Socket.instances.push(this); }
  open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
  message(value) { const event = new Event("message"); event.data = typeof value === "string" ? value : JSON.stringify(value); this.dispatchEvent(event); }
  reply(id, result) { this.message({ jsonrpc: "2.0", id, result }); }
  send(value) { this.sent.push(JSON.parse(value)); }
  close() { if (this.readyState === 3) return; this.closes++; this.readyState = 3; this.dispatchEvent(new Event("close")); }
}
beforeEach(() => { Socket.instances = []; globalThis.WebSocket = Socket; });
afterEach(() => { for (const socket of Socket.instances) socket.close(); globalThis.WebSocket = original; });
const info = () => ({ port: 12345, token: "a".repeat(64), instanceId: "synthetic", root: "/private/fixture", syntheticOnly: true });
const tick = () => new Promise(resolve => setImmediate(resolve));
async function setup() {
  let disconnects = 0; const client = new WorkspaceDevConnectionClient(info(), () => disconnects++), socket = Socket.instances.at(-1);
  const ready = client.initialize(info().token); socket.open(); await tick();
  socket.reply(socket.sent[0].id, { capabilities: ["workspace.local-dev.v2"], syntheticOnly: true }); await ready;
  return { client, socket, disconnects: () => disconnects };
}
test("formal connection accepts workspace.v1 only, not a Lab or real-key acceptance host", async () => {
  for (const reply of [{ capabilities: ["workspace.v1"], executionMode: "workspace", syntheticOnly: false }, { capabilities: ["workspace.local-dev.v2"], executionMode: "synthetic", syntheticOnly: true }]) {
    const client = new WorkspaceDevConnectionClient({ ...info(), syntheticOnly: false, executionMode: "workspace" }, () => {}), socket = Socket.instances.at(-1);
    const ready = client.initialize(info().token), outcome = reply.executionMode === "workspace" ? ready : assert.rejects(ready);
    socket.open(); await tick(); socket.reply(socket.sent[0].id, reply); await outcome; assert.equal(socket.closes, reply.executionMode === "workspace" ? 0 : 1); client.close();
  }
});
test("conversation diagnostic reading is negotiated only on formal connections", async () => {
  const capability = "workspace.conversation-diagnostics.v1";
  for (const [formal, offered] of [[true, true], [true, false], [false, true]]) {
    const connection = formal ? { ...info(), syntheticOnly: false, executionMode: "workspace" } : info();
    const client = new WorkspaceDevConnectionClient(connection, () => {});
    const socket = Socket.instances.at(-1);
    const ready = client.initialize(connection.token);
    socket.open(); await tick();
    assert.equal(socket.sent[0].params.clientCapabilities.includes(capability), formal);
    socket.reply(socket.sent[0].id, {
      capabilities: [formal ? "workspace.v1" : "workspace.local-dev.v2", ...(offered ? [capability] : [])],
      executionMode: formal ? "workspace" : "synthetic", syntheticOnly: !formal,
    });
    await ready;
    assert.equal(client.supportsCapability(capability), formal && offered);
    assert.equal(socket.sent[0].params.clientCapabilities.includes("workspace.file-links.v1"), false);
    client.close();
  }
});
test("formal P1 startup forwards the current local preference and requires both capabilities", async t => {
  const found = new Map([["hara.violet-appearance.v1", JSON.stringify({ showReasoningSummary: false })]]);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: key => found.get(key) ?? null }, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else delete globalThis.localStorage;
  });
  const steps = "workspace.live-trace.v1", summary = "workspace.live-trace.reasoning-summary.v1";
  for (const [capabilities, enabled] of [[[steps, summary], false], [[summary], true], [[steps], true]]) {
    const client = new WorkspaceDevConnectionClient({ ...info(), syntheticOnly: false, executionMode: "workspace" }, () => {});
    const socket = Socket.instances.at(-1), ready = client.initialize(info().token);
    socket.open(); await tick();
    assert.equal(socket.sent[0].params.liveTraceReasoningSummary, enabled);
    assert.ok(socket.sent[0].params.clientCapabilities.includes(steps));
    assert.ok(socket.sent[0].params.clientCapabilities.includes(summary));
    socket.reply(socket.sent[0].id, { capabilities: ["workspace.v1", ...capabilities], executionMode: "workspace", syntheticOnly: false });
    await ready;
    assert.equal(client.supportsCapability(summary), capabilities.includes(steps) && capabilities.includes(summary));
    client.close();
    found.delete("hara.violet-appearance.v1");
  }
});
test("file links require a valid native pairing ID as well as formal Core negotiation", async () => {
  const capability = "workspace.file-links.v1";
  const id = "d86409c3-bb67-4a54-bd6d-f6c3480bb7c4";
  for (const [formal, nativeId, offered] of [[true, id, true], [true, id, false], [true, "bad", true], [false, id, true]]) {
    const connection = formal ? { ...info(), syntheticOnly: false, executionMode: "workspace" } : info();
    const client = new WorkspaceDevConnectionClient(connection, () => {});
    const socket = Socket.instances.at(-1);
    const ready = client.initialize(connection.token, nativeId);
    socket.open(); await tick();
    assert.equal(socket.sent[0].params.fileLinkBindingId, formal && nativeId === id ? id : undefined);
    assert.equal(socket.sent[0].params.clientCapabilities.includes(capability), formal && nativeId === id);
    socket.reply(socket.sent[0].id, {
      capabilities: [formal ? "workspace.v1" : "workspace.local-dev.v2", ...(offered ? [capability] : [])],
      executionMode: formal ? "workspace" : "synthetic", syntheticOnly: !formal,
    });
    await ready;
    assert.equal(client.supportsCapability(capability), formal && offered && nativeId === id);
    client.close();
  }
});
test("formal startup negotiates reasoning summaries independently of native file links", async () => {
  const steps = "workspace.live-trace.v1";
  const summary = "workspace.live-trace.reasoning-summary.v1";
  const links = "workspace.file-links.v1";
  const bindingId = "d86409c3-bb67-4a54-bd6d-f6c3480bb7c4";
  const connection = { ...info(), syntheticOnly: false, executionMode: "workspace" };
  for (const id of [undefined, bindingId]) {
    const client = new WorkspaceDevConnectionClient(connection, () => {});
    const socket = Socket.instances.at(-1);
    const ready = client.initialize(connection.token, id);
    socket.open();
    await tick();
    const request = socket.sent[0];
    assert.equal(request.params.fileLinkBindingId, id);
    assert.equal(request.params.liveTraceReasoningSummary, true);
    assert.ok(request.params.clientCapabilities.includes(summary));
    assert.equal(request.params.clientCapabilities.includes(links), Boolean(id));
    socket.reply(request.id, {
      capabilities: ["workspace.v1", steps, summary, links],
      executionMode: "workspace", syntheticOnly: false,
    });
    await ready;
    assert.equal(client.supportsCapability(summary), true);
    assert.equal(client.supportsCapability(links), Boolean(id));
    client.close();
  }
});
test("Kimi plan requires the formal client and both negotiated capabilities", async () => {
  const live = "workspace.live-trace.v1", plan = "workspace.live-trace.plan.v1";
  for (const [formal, granted] of [[true, [live, plan]], [true, [plan]], [true, [live]], [false, [live, plan]]]) {
    const connection = formal ? { ...info(), syntheticOnly: false, executionMode: "workspace" } : info();
    const client = new WorkspaceDevConnectionClient(connection, () => {});
    const socket = Socket.instances.at(-1), ready = client.initialize(connection.token);
    socket.open(); await tick();
    assert.equal(socket.sent[0].params.clientCapabilities.includes(plan), formal);
    socket.reply(socket.sent[0].id, {
      capabilities: [formal ? "workspace.v1" : "workspace.local-dev.v2", ...granted],
      executionMode: formal ? "workspace" : "synthetic", syntheticOnly: !formal,
    });
    await ready;
    assert.equal(client.supportsCapability(plan), formal && granted.includes(live) && granted.includes(plan));
    client.close();
  }
});

test("invalid native transport metadata never opens a socket or falls back", () => {
  for (const invalid of [{ ...info(), port: 0 }, { ...info(), port: 65536 }, { ...info(), token: "bad" }, { ...info(), syntheticOnly: false }]) {
    assert.throws(() => new WorkspaceDevConnectionClient(invalid, () => {}));
  }
  assert.equal(Socket.instances.length, 0);
});
test("unsupported/legacy capability closes rather than calling old initialization/config", async () => {
  const client = new WorkspaceDevConnectionClient(info(), () => {}), socket = Socket.instances.at(-1);
  const ready = client.initialize(info().token); const rejected = assert.rejects(ready, error => error.messageKey === "ws.rpc.unsupportedDev"); socket.open(); await tick();
  socket.reply(socket.sent[0].id, { capabilities: ["legacy"], syntheticOnly: false }); await rejected;
  assert.equal(socket.closes, 1); assert.deepEqual(socket.sent.map(row => row.method), ["initialize"]);
});
test("mixed-version and malformed capability responses never grant missing features", async () => {
  for (const capabilities of [["workspace.v2", "workspace.native-session.v1"], ["workspace.v1", { future: true }], "workspace.v1"]) {
    const client = new WorkspaceDevConnectionClient({ ...info(), syntheticOnly: false, executionMode: "workspace" }, () => {}), socket = Socket.instances.at(-1);
    const ready = assert.rejects(client.initialize(info().token), error => error.messageKey === "ws.rpc.unsupportedDev"); socket.open(); await tick();
    socket.reply(socket.sent[0].id, { capabilities, syntheticOnly: false, executionMode: "workspace" }); await ready;
    assert.equal(client.supportsCapability("workspace.native-session.v1"), false);
    assert.deepEqual(socket.sent.map(row => row.method), ["initialize"]);
  }
  const client = new WorkspaceDevConnectionClient({ ...info(), syntheticOnly: false, executionMode: "workspace" }, () => {}), socket = Socket.instances.at(-1);
  const ready = client.initialize(info().token); socket.open(); await tick();
  socket.reply(socket.sent[0].id, { capabilities: ["workspace.v1", "future.optional.v1"], syntheticOnly: false, executionMode: "workspace" }); await ready;
  assert.equal(client.supportsCapability("workspace.native-session.v1"), false, "unknown optional features do not imply known features");
  client.close(); assert.equal(client.supportsCapability("workspace.v1"), false);
});
test("late socket events after disconnect cannot revive scoped notifications or capabilities", async () => {
  const f = await setup(), changed = []; f.client.setChangedListener(id => changed.push(id));
  assert.equal(f.client.supportsCapability("workspace.local-dev.v2"), true);
  f.socket.close(); f.socket.message({ method: "workspace.changed", params: { workspaceId: "stale" } });
  assert.deepEqual(changed, []); assert.equal(f.client.supportsCapability("workspace.local-dev.v2"), false);
});
test("authentication token is sent only in initialize, not business mutations", async () => {
  const f = await setup(); assert.equal(f.socket.url, "ws://127.0.0.1:12345");
  assert.deepEqual(f.socket.sent[0].params.clientCapabilities, ["workspace.extensions.manager.v1", "workspace.extensions.owner-review.v1", "workspace.assistant-preview.v1", "workspace.folder-access.read.v1", "workspace.paused-closeout.v1",
    "workspace.rate-limit-wait.v1", "workspace.question-withdrawal.v1", "workspace.live-trace.v1"]);
  const request = f.client.request("workspace.list", {}); const sent = f.socket.sent.at(-1);
  assert.equal(JSON.stringify(sent).includes(info().token), false); f.socket.reply(sent.id, { revision: 0 }); assert.deepEqual(await request, { revision: 0 });
});
test("malformed/foreign replies do not settle a request and scoped notifications are metadata only", async () => {
  const f = await setup(), changed = []; f.client.setChangedListener(id => changed.push(id));
  const request = f.client.request("workspace.snapshot", { workspaceId: "A", agentId: "main" }); const id = f.socket.sent.at(-1).id;
  f.socket.message("invalid json"); f.socket.reply(id + 10, { wrong: true });
  f.socket.message({ method: "workspace.changed", params: { workspaceId: "A" } }); assert.deepEqual(changed, ["A"]);
  f.socket.reply(id, { expected: true }); assert.deepEqual(await request, { expected: true });
});
test('change notifications preserve an optional colleague identity without accepting malformed metadata', async () => {
  const f=await setup(), changes=[];f.client.setChangedListener((workspaceId,agentId)=>changes.push([workspaceId,agentId]));
  f.socket.message({method:'workspace.changed',params:{workspaceId:'A',agentId:'colleague-141'}});
  f.socket.message({method:'workspace.changed',params:{workspaceId:'A',agentId:42}});
  f.socket.message({method:'workspace.changed',params:{agentId:'colleague-141'}});
  assert.deepEqual(changes,[['A','colleague-141'],['A',undefined]]);
  assert.equal(f.socket.sent.length,1,'Notifications do not dispatch mutations');
});
test("disconnect rejects every pending request without automatic resend or reconnection", async () => {
  const f = await setup(), one = f.client.request("workspace.list", {}), two = f.client.request("workspace.snapshot", { workspaceId: "A" });
  const replies = Promise.allSettled([one, two]); f.socket.close(); assert.ok((await replies).every(row => row.status === "rejected"));
  assert.equal(f.disconnects(), 1); assert.equal(Socket.instances.length, 1); assert.equal(f.socket.sent.length, 3);
});
test("real-key attachment requires matching private native mode and exact new capability, never downgrades", async () => {
  for (const result of [
    { capabilities: ["workspace.local-dev.v2"], syntheticOnly: false, executionMode: "ark-real-key" },
    { capabilities: ["workspace.local-dev.v2", "workspace.real-key-slice.v1"], syntheticOnly: true, executionMode: "synthetic" },
    { capabilities: ["workspace.local-dev.v2", "workspace.real-key-slice.v1"], syntheticOnly: false, executionMode: "ark-real-key" },
  ]) {
    const client = new WorkspaceDevConnectionClient({ ...info(), syntheticOnly: false, executionMode: "ark-real-key" }, () => {});
    const socket = Socket.instances.at(-1), ready = client.initialize(info().token);
    const checked = result.syntheticOnly === false && result.capabilities.length === 2 ? ready : assert.rejects(ready, error => error.messageKey === "ws.rpc.unsupportedDev");
    socket.open(); await tick(); socket.reply(socket.sent[0].id, result); await checked; client.close();
  }
});
test("15-second transport expiry is typed unknown, late ACK is ignored and no mutation is resent", async t => {
  const f = await setup(); t.mock.timers.enable({ apis: ["setTimeout"] });
  let settled = false;
  const request = f.client.request("workspace.session.resume", { requestId: "one-original-nonce" });
  const checked = assert.rejects(request, error => { settled = true; return error instanceof WorkspaceRpcWaitError && error.method === "workspace.session.resume"; });
  const id = f.socket.sent.at(-1).id; t.mock.timers.tick(14999); await tick(); assert.equal(settled, false);
  t.mock.timers.tick(1); await checked; f.socket.reply(id, { runId: "accepted-before-expiry" });
  const lookup = f.client.request("workspace.session.receipt", { requestId: "one-original-nonce" });
  f.socket.reply(f.socket.sent.at(-1).id, { state: "accepted" }); assert.deepEqual(await lookup, { state: "accepted" });
  assert.equal(f.socket.sent.filter(row => row.method === "workspace.session.resume").length, 1);
});
test("a synchronous transport send failure cleans its timer without reconnecting or retrying", async () => {
  const f = await setup(), originalSend = f.socket.send;
  f.socket.send = () => { throw new Error("synthetic socket failure"); };
  await assert.rejects(f.client.request("workspace.session.send", {}), error => error.messageKey === "ws.rpc.transportLost");
  f.socket.send = originalSend;
  const lookup = f.client.request("workspace.session.receipt", {}); f.socket.reply(f.socket.sent.at(-1).id, { state: "unknown" }); await lookup;
  assert.equal(Socket.instances.length, 1); assert.equal(f.socket.sent.some(row => row.method === "workspace.session.send"), false);
});
test("closing while waiting for a socket fails initialization immediately without a timer retry or business request", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new WorkspaceDevConnectionClient(info(), () => {}), socket = Socket.instances.at(-1);
  const first = assert.rejects(client.initialize(info().token), error => error.messageKey === "ws.rpc.connectFailed");socket.close();await first;
  await assert.rejects(client.initialize(info().token), error => error.messageKey === "ws.rpc.localClosed");t.mock.timers.tick(10000);
  assert.deepEqual(socket.sent, []);assert.equal(Socket.instances.length, 1);
});
test("optional clock calibration runs once and only annotates message submission", async () => {
 const client=new WorkspaceDevConnectionClient(info(),()=>{}),socket=Socket.instances.at(-1),ready=client.initialize(info().token);
 socket.open();await tick();socket.reply(socket.sent[0].id,{capabilities:["workspace.local-dev.v2","workspace.message-timing.v1"],syntheticOnly:true});await tick();
 assert.equal(socket.sent.at(-1).method,"workspace.message-timing.clock");socket.reply(socket.sent.at(-1).id,{hostAtMs:performance.now()+1000});await ready;
 for(const method of ["workspace.session.send","workspace.session.resume","workspace.session.answer","workspace.session.receipt"]){
  const request=client.request(method,{requestId:"original"}),sent=socket.sent.at(-1);
  assert.equal(Object.hasOwn(sent.params,"timing"),method!=="workspace.session.receipt");
  if(sent.params.timing){assert.ok(sent.params.timing.hostAtMs>1000);assert.ok(sent.params.timing.errorMs<=1000);}
  socket.reply(sent.id,{});await request;
 }
 assert.equal(socket.sent.filter(row=>row.method==="workspace.message-timing.clock").length,1);client.close();assert.equal(client.timingNow(),null);
});

test("archive errors retain only fixed recovery reasons, never arbitrary server error data",async()=>{
 const {client,socket}=await setup();const pending=client.request("workspace.agents.setArchived",{}),id=socket.sent.at(-1).id;
 socket.message({jsonrpc:"2.0",id,error:{code:-32602,message:"Synthetic cleanup timeout",data:{archiveReason:"archive_drain_timeout",privatePayload:"must not copy"}}});
 await assert.rejects(pending,error=>error.archiveReason==="archive_drain_timeout"&&error.code===-32602&&error.data===undefined&&error.privatePayload===undefined);
 const unknown=client.request("workspace.agents.setArchived",{});socket.message({jsonrpc:"2.0",id:socket.sent.at(-1).id,error:{code:-32602,message:"Synthetic unknown",data:{archiveReason:"untrusted-reason"}}});await assert.rejects(unknown,error=>error.archiveReason===undefined);client.close();
});


test("B2 request locales follow current preference; closed error codes localize and retain numeric/archive compatibility", async () => {
  const originalStorage = globalThis.localStorage; let locale = "en";
  globalThis.localStorage = { getItem: () => locale };
  try {
    const client = new WorkspaceDevConnectionClient(info(), () => {}), socket = Socket.instances.at(-1);
    const ready = client.initialize(info().token); socket.open(); await tick();
    assert.deepEqual(socket.sent[0].params.clientLocale, { tag: "en", fallback: [] });
    socket.reply(socket.sent[0].id, { capabilities: ["workspace.local-dev.v2", "workspace.i18n.v1"], syntheticOnly: true }); await ready;
    locale = "zh-Hans"; const pending = client.request("workspace.session.send", { clientLocale: { tag: "evil", fallback: [] } });
    assert.deepEqual(socket.sent.at(-1).params.clientLocale, { tag: "zh-Hans", fallback: ["en"] });
    const checked = assert.rejects(pending, error => error.code === -32602 && error.publicCode === "message_invalid" && error.message === "请输入有效消息后再试。" && String(error) === "core.error.message_invalid" && error.technicalDetail === "safe diagnostic");
    socket.message({ jsonrpc: "2.0", id: socket.sent.at(-1).id, error: { code: -32602, message: "internal raw English", data: { code: "message_invalid", params: {}, technicalDetail: "safe diagnostic", privatePayload: "never copy" } } }); await checked; client.close();
  } finally { if (originalStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = originalStorage; }
});

test("older Core capability keeps method field compatibility after locale-aware initialization", async () => {
  const {client,socket} = await setup(); const pending = client.request("workspace.list", {});
  assert.equal(Object.prototype.hasOwnProperty.call(socket.sent.at(-1).params,"clientLocale"),false);socket.reply(socket.sent.at(-1).id,{});await pending;client.close();
});

test("only authenticated credential add/edit use a 35-second deadline; never resend a mutation", async t => {
  const capability = "workspace.credential-storage.v1";
  for (const advertised of [false, true]) {
    const client = new WorkspaceDevConnectionClient({ ...info(), syntheticOnly: false, executionMode: "workspace" }, () => {});
    const socket = Socket.instances.at(-1);
    const ready = client.initialize(info().token);
    socket.open();
    await tick();
    socket.reply(socket.sent[0].id, {
      capabilities: advertised ? ["workspace.v1", capability] : ["workspace.v1"],
      syntheticOnly: false, executionMode: "workspace",
    });
    await ready;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      for (const method of ["workspace.connection.add", "workspace.connection.edit", "workspace.connection.cleanup", "workspace.snapshot"]) {
        let expired = false;
        const result = client.request(method, {});
        const expected = assert.rejects(result, error => {
          expired = true;
          return error instanceof WorkspaceRpcWaitError && error.method === method;
        });
        const longWait = advertised && (method.endsWith(".add") || method.endsWith(".edit"));
        t.mock.timers.tick((longWait ? 35000 : 15000) - 1);
        await tick();
        assert.equal(expired, false);
        t.mock.timers.tick(1);
        await expected;
        assert.equal(socket.sent.filter(entry => entry.method === method).length, 1);
      }
    } finally {
      t.mock.timers.reset();
      client.close();
    }
  }
});

test("only negotiated live trace notifications reach the scoped state", async () => {
  for (const trace of [false, true]) {
    const client = new WorkspaceDevConnectionClient(info(), () => {});
    const socket = Socket.instances.at(-1), events = [];
    client.setLiveTraceListener(value => events.push(value));
    const ready = client.initialize(info().token);
    socket.open(); await tick();
    socket.message({ method: "workspace.live-trace", params: { marker: "before" } });
    socket.reply(socket.sent[0].id, { capabilities: ["workspace.local-dev.v2", ...(trace ? ["workspace.live-trace.v1"] : [])], syntheticOnly: true });
    await ready;
    const requested = socket.sent[0].params.clientCapabilities.includes("workspace.live-trace.v1");
    assert.equal(client.supportsCapability("workspace.live-trace.v1"), requested && trace);
    socket.message({ method: "workspace.live-trace", params: { marker: "during" } });
    socket.close();
    socket.message({ method: "workspace.live-trace", params: { marker: "after" } });
    assert.deepEqual(events, requested && trace ? [{ marker: "during" }, null] : [null]);
  }
});

test("command cards require the private production handshake and both acknowledged capabilities", async () => {
  const work = "workspace.chat-work.v1", cards = "workspace.chat-work.commands.v1";
  for (const [formal, privateChat, offered] of [
    [true, true, [work, cards]], [true, true, [work]], [true, true, [cards]],
    [true, false, [work, cards]], [false, true, [work, cards]],
  ]) {
    const connection = formal ? { ...info(), syntheticOnly: false, executionMode: "workspace" } : info();
    const client = new WorkspaceDevConnectionClient(connection, () => {});
    const socket = Socket.instances.at(-1);
    const ready = client.initialize(connection.token, undefined, privateChat);
    socket.open();
    await tick();
    for (const name of [work, cards]) assert.equal(socket.sent[0].params.clientCapabilities.includes(name), formal && privateChat);
    socket.reply(socket.sent[0].id, {
      capabilities: [formal ? "workspace.v1" : "workspace.local-dev.v2", ...offered],
      executionMode: formal ? "workspace" : "synthetic", syntheticOnly: !formal,
    });
    await ready;
    assert.equal(client.supportsCapability(work), formal && privateChat && offered.includes(work));
    assert.equal(client.supportsCapability(cards), formal && privateChat && offered.includes(work) && offered.includes(cards));
    client.close();
  }
});

test("native Claude outcomes require both a production private offer and a Core echo", async () => {
  const capability = "workspace.runtime.claude-outcome.v1";
  for (const [formal, privateChat, echoed] of [[true, true, true], [true, true, false], [true, false, true], [false, true, true]]) {
    const connection = formal ? { ...info(), syntheticOnly: false, executionMode: "workspace" } : info();
    const client = new WorkspaceDevConnectionClient(connection, () => {});
    const socket = Socket.instances.at(-1);
    const ready = client.initialize(connection.token, undefined, privateChat);
    socket.open();
    await tick();
    assert.equal(socket.sent[0].params.clientCapabilities.includes(capability), formal && privateChat);
    socket.reply(socket.sent[0].id, {
      capabilities: [formal ? "workspace.v1" : "workspace.local-dev.v2", ...(echoed ? [capability] : [])],
      executionMode: formal ? "workspace" : "synthetic", syntheticOnly: !formal,
    });
    await ready;
    assert.equal(client.supportsCapability(capability), formal && privateChat && echoed);
    client.close();
  }
});


test("runtime admission reasons require a private production offer and reset on reauthentication", async () => {
  const capability = "workspace.runtime-admission-reasons.v1";
  for (const [formal, privateChat, echoed] of [[true, true, true], [true, true, false], [true, false, true], [false, true, true]]) {
    const connection = formal ? { ...info(), syntheticOnly: false, executionMode: "workspace" } : info();
    const client = new WorkspaceDevConnectionClient(connection, () => {});
    const socket = Socket.instances.at(-1);
    const ready = client.initialize(connection.token, undefined, privateChat);
    socket.open();
    await tick();
    const basic = formal ? "workspace.v1" : "workspace.local-dev.v2";
    const result = { capabilities: [basic, ...(echoed ? [capability] : [])],
      executionMode: formal ? "workspace" : "synthetic", syntheticOnly: !formal };
    assert.equal(socket.sent[0].params.clientCapabilities.includes(capability), formal && privateChat);
    socket.reply(socket.sent[0].id, result);
    await ready;
    assert.equal(client.supportsCapability(capability), formal && privateChat && echoed);
    if (formal && privateChat && echoed) {
      const older = client.initialize(connection.token, undefined, true);
      const current = client.initialize(connection.token, undefined, true);
      assert.equal(client.supportsCapability(capability), false);
      socket.reply(socket.sent[2].id, {...result, capabilities: [basic]});
      await current;
      socket.reply(socket.sent[1].id, result);
      await assert.rejects(older, /disconnected/);
      assert.equal(client.supportsCapability(capability), false);
    }
    client.close();
    assert.equal(client.supportsCapability(capability), false);
  }
});

test("Reply To is negotiated only for the formal private chat socket and an echoed capability", async () => {
  const capability = "workspace.reply-to.v1";
  for (const [formal, privateChat, offered] of [[true,true,true],[true,true,false],[true,false,true],[false,true,true]]) {
    const connection=formal?{...info(),syntheticOnly:false,executionMode:"workspace"}:info();
    const client=new WorkspaceDevConnectionClient(connection,()=>{}), socket=Socket.instances.at(-1);
    const ready=client.initialize(connection.token,undefined,privateChat);socket.open();await tick();
    assert.equal(socket.sent[0].params.clientCapabilities.includes(capability),formal&&privateChat);
    socket.reply(socket.sent[0].id,{capabilities:[formal?"workspace.v1":"workspace.local-dev.v2",...(offered?[capability]:[])],executionMode:formal?"workspace":"synthetic",syntheticOnly:!formal});
    await ready;assert.equal(client.supportsCapability(capability),formal&&privateChat&&offered);client.close();
  }
});

test("preview negotiation requires native formats, local private chat and exact Core intersection",async()=>{
 const links="workspace.file-links.v1",preview="workspace.file-preview.v1";
 const id="d86409c3-bb67-4a54-bd6d-f6c3480bb7c4";
 const connection={...info(),syntheticOnly:false,executionMode:"workspace"};
 for(const [offered,privateChat,echoed,echoLinks,expected] of [
  [["md","csv"],true,["md"],true,["md"]],
  [[],true,["md"],true,[]],
  [["md"],true,["csv"],true,[]],
  [["md"],true,["md","md"],true,[]],
  [["md"],false,["md"],true,[]],
  [["md"],true,["md"],false,[]],
 ]){
  const client=new WorkspaceDevConnectionClient(connection,()=>{});
  const socket=Socket.instances.at(-1),ready=client.initialize(connection.token,id,privateChat,offered);
  socket.open();await tick();
  assert.equal(socket.sent[0].params.clientCapabilities.includes(preview),privateChat&&offered.length>0);
  socket.reply(socket.sent[0].id,{capabilities:["workspace.v1",preview,...(echoLinks?[links]:[])],executionMode:"workspace",syntheticOnly:false,filePreviewFormats:echoed});
  await ready;
  assert.deepEqual(client.filePreviewFormats(),expected);
  assert.equal(client.supportsCapability(preview),expected.length>0);
  assert.deepEqual(client.filePreviewBinding(),expected.length?{bindingId:id,formats:expected}:null);
  client.close();
  assert.equal(client.filePreviewBinding(),null);
 }
});

test("native-zero connection is offered in formal private and group views, requires ACK, and clears on reauth", async () => {
  const capability="workspace.native-zero-connection.v1";
  for (const [formal,privateChat,echoed] of [[true,true,true],[true,false,true],[true,true,false],[false,false,true]]) {
    const connection=formal?{...info(),syntheticOnly:false,executionMode:"workspace"}:info();
    const client=new WorkspaceDevConnectionClient(connection,()=>{}),socket=Socket.instances.at(-1);
    const ready=client.initialize(connection.token,undefined,privateChat);socket.open();await tick();
    assert.equal(socket.sent[0].params.clientCapabilities.includes(capability),formal);
    const basic=formal?"workspace.v1":"workspace.local-dev.v2";
    const result={capabilities:[basic,...(echoed?[capability]:[])],executionMode:formal?"workspace":"synthetic",syntheticOnly:!formal};
    socket.reply(socket.sent[0].id,result);await ready;
    assert.equal(client.supportsCapability(capability),formal&&echoed);
    if(formal&&echoed){
      const older=client.initialize(connection.token,undefined,true);
      const current=client.initialize(connection.token,undefined,false);
      assert.equal(client.supportsCapability(capability),false);
      socket.reply(socket.sent[2].id,{...result,capabilities:[basic]});await current;
      socket.reply(socket.sent[1].id,result);await assert.rejects(older,/disconnected/);
      assert.equal(client.supportsCapability(capability),false);
    }
    client.close();assert.equal(client.supportsCapability(capability),false);
  }
});

test("read-scope requires a Workspace offer, a matching ACK and the Seatbelt platform", async () => {
  const name = "workspace.runtime-read-scope.v1";
  const mac = {writeProtection: "seatbelt", permissionTiers: ["full-protected", "controlled"], fullProtectedReadScope: "not_narrowed"};
  const none = {writeProtection: "none", permissionTiers: ["controlled"], fullProtectedReadScope: "not_narrowed"};
  for (const [formal, ack, platform, allowed] of [
    [true, true, mac, true], [true, false, mac, false], [true, true, none, false], [false, true, mac, false],
    [true, true, undefined, false], [true, true, {...mac, fullProtectedReadScope: "unrecognized"}, true],
  ]) {
    const connection = formal ? {...info(), syntheticOnly: false, executionMode: "workspace"} : info();
    const client = new WorkspaceDevConnectionClient(connection, () => {});
    const socket = Socket.instances.at(-1), ready = client.initialize(connection.token);
    socket.open(); await tick();
    const basic = formal ? "workspace.v1" : "workspace.local-dev.v2";
    const reply = {capabilities: [basic, ...(ack ? [name] : [])], syntheticOnly: !formal,
      executionMode: formal ? "workspace" : "synthetic", runtimePlatform: platform};
    assert.equal(socket.sent[0].params.clientCapabilities.includes(name), formal);
    socket.reply(socket.sent[0].id, reply);
    await ready;
    assert.equal(client.supportsCapability(name), allowed);
    assert.equal(client.runtimePlatform().fullProtectedReadScope, allowed && platform === mac ? "not_narrowed" : undefined);
    if (allowed) {
      const reauth = client.initialize(connection.token);
      assert.equal(client.supportsCapability(name), false);
      assert.equal(client.runtimePlatform().fullProtectedReadScope, undefined);
      socket.reply(socket.sent.at(-1).id, {...reply, capabilities: [basic]});
      await reauth;
      assert.equal(client.supportsCapability(name), false);
      assert.equal(client.runtimePlatform().fullProtectedReadScope, undefined);
    }
    client.close();
  }
});
