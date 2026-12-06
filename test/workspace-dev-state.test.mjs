import assert from "node:assert/strict";
import test from "node:test";
import { connectionProbeScope } from "../src/workspace-connection-probe.ts";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { WorkspaceRpcWaitError } from "../src/workspace-dev-errors.ts";
import { workspaceConversationReplying, workspaceRecoveryState } from "../src/workspace-resume.ts";

const defer = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const agents = ["main", "coder"].map(agentId => ({ agentId, kind: agentId === "main" ? "main" : "colleague", state: "active",
  identity: { displayName: agentId }, runtime: { id: "pi", label: "Pi", available: true } }));
const directory = { revision: 2, activeWorkspaceId: null, syntheticOnly: true, workspaces: ["A", "B"].map(workspaceId => ({ workspaceId, label: workspaceId, active: true, role: "OWNER" })) };
const snapshot = (workspaceId = "A", selectedAgentId = "main", resourceGeneration = "generation-1") => ({ workspaceId, selectedAgentId, resourceGeneration,
  label: workspaceId, agents, syntheticOnly: true, connections: { revision: 1, defaultConnectionId: "synthetic", connections: [] }, approvals: [],
  conversation: { revision: 0, state: "completed", sessionId: `${workspaceId}-${selectedAgentId}`, taskId: null, runId: null, taskState: null,
    objective: "", history: [], pastTaskCount: 0, usage: { modelCalls: 0, inputTokens: 0, outputTokens: 0 }, runUsage: { modelCalls: 0, inputTokens: 0, outputTokens: 0 }, completion: null } });
function fixture(production = false, capabilities = []) {
  const calls = [], handlers = {}; let serial = 0;
  const rpc = { supportsCapability: name => capabilities.includes(name), async request(method, params) { calls.push({ method, params }); if (handlers[method]) return handlers[method](params);
    if (method === "workspace.list") return production ? { ...directory, syntheticOnly: false, executionMode: "workspace" } : directory;
    if (["workspace.select", "workspace.snapshot", "workspace.agent.select"].includes(method)) {
      const value = snapshot(params.workspaceId, params.agentId);
      return production ? { ...value, syntheticOnly: false, executionMode: "workspace" } : value;
    }
    return {}; } };
  const model = new WorkspaceDevModel(rpc, () => `nonce-${++serial}`, !production, production ? "workspace" : "synthetic");
  return { model, rpc, calls, handlers, ready: () => model.selectWorkspace("A") };
}

test("document authority is exact current local connection and saved assistant source, not capability alone", async () => {
  const capabilities=["workspace.file-links.v1","workspace.file-preview.v1"];
  const f=fixture(true,capabilities);
  const bindingId="a86409c3-bb67-4a54-bd6d-f6c3480bb7c4";
  let binding={bindingId,formats:["md","csv"]};
  f.rpc.filePreviewBinding=()=>binding;
  const source={historyIndex:0,digest:"a".repeat(64)},text="/fixture/readme.md:1";
  let row={role:"assistant",text,tools:[],fileLinkSource:source};
  f.handlers["workspace.snapshot"]=()=>{
    const value=snapshot();
    return {...value,syntheticOnly:false,executionMode:"workspace",conversation:{...value.conversation,history:[row]}};
  };
  await f.ready(); await f.model.refresh();
  const authority=f.model.filePreviewAuthority();
  assert.ok(authority);
  assert.deepEqual(authority.formats,["md","csv"]);
  assert.equal(f.model.savedFilePreviewCurrent(authority.scope,source,text),true);
  assert.equal(f.model.savedFilePreviewCurrent(authority.scope,source,text+"x"),false);
  row={...row,fileLinkSource:{...source,digest:"b".repeat(64)}};
  await f.model.refresh();
  assert.equal(f.model.savedFilePreviewCurrent(authority.scope,source,text),false);
  binding={...binding,bindingId:"b86409c3-bb67-4a54-bd6d-f6c3480bb7c4"};
  assert.notEqual(f.model.filePreviewAuthority()?.scope,authority.scope);
  binding={...binding,formats:[]}; assert.equal(f.model.filePreviewAuthority(),null);
  binding=null; assert.equal(f.model.filePreviewAuthority(),null);
  const synthetic=fixture(false,capabilities);
  synthetic.rpc.filePreviewBinding=()=>({bindingId,formats:["md"]});
  await synthetic.ready(); assert.equal(synthetic.model.filePreviewAuthority(),null);
});

for (const agentId of ["main", "coder"]) test(agentId + " inventory failure softly blocks start/resume, preserves drafts and recovers after a successful retry", async () => {
  const f = fixture(); await f.ready();
  if (agentId !== "main") await f.model.selectAgent(agentId);
  f.model.setDraft("Keep this draft");
  f.handlers["workspace.runtime.listModels"] = () => { throw new Error("fixture inventory failed"); };
  await assert.rejects(f.model.listRuntimeModels("pi"), /fixture inventory failed/);
  await f.model.refresh();
  assert.equal(f.model.getSnapshot().runtimeBlocked, true);
  await f.model.send(); await f.model.send(true);
  assert.equal(f.calls.some(row => /workspace\.session\.(send|resume)$/.test(row.method)), false);
  assert.equal(f.model.getSnapshot().draft, "Keep this draft");
  assert.equal(f.model.getSnapshot().error, "ws.runtimeAccess.runBlocked");
  f.handlers["workspace.runtime.listModels"] = () => ({ runtimeId: "pi", revision: 1, selectedModelId: "ready", models: [{ id: "ready", label: "Ready" }] });
  await f.model.listRuntimeModels("pi");
  assert.equal(f.model.getSnapshot().runtimeBlocked, false);
  await f.model.send();
  assert.equal(f.calls.find(row => row.method === "workspace.session.send").params.agentId, agentId);
});

test("an unavailable binding blocks starts without requiring a model-inventory request", async () => {
  const f = fixture(); await f.ready();
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), runtimeOptions: [{ id: "pi", available: false, reason: "integrity_failed" }] });
  await f.model.refresh(); f.model.setDraft("Keep for repair"); await f.model.send();
  assert.equal(f.model.getSnapshot().runtimeBlocked, true);
  assert.equal(f.calls.some(row => row.method === "workspace.session.send"), false);
  assert.equal(f.model.getSnapshot().draft, "Keep for repair");
});

test("late inventory failures cannot block another colleague, workspace or runtime binding", async () => {
  for (const change of ["colleague", "workspace", "runtime"]) {
    const f = fixture(), pending = defer(); await f.ready();
    f.handlers["workspace.runtime.listModels"] = () => pending.promise;
    const old = assert.rejects(f.model.listRuntimeModels("pi"), /old inventory/);
    if (change === "colleague") await f.model.selectAgent("coder");
    else if (change === "workspace") await f.model.selectWorkspace("B");
    else {
      f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), agents: agents.map(row => row.agentId === "main"
        ? { ...row, configRevision: 3, runtime: { id: "codex", label: "Codex", available: true } } : row) });
      await f.model.refresh();
    }
    pending.reject(new Error("old inventory")); await old;
    assert.equal(f.model.getSnapshot().runtimeBlocked, false, change);
  }
});

test("empty model catalogs block starts and the newest retry owns recovery", async () => {
  const f = fixture(); await f.ready();
  f.handlers["workspace.runtime.listModels"] = () => ({ runtimeId: "pi", revision: 1, selectedModelId: null, models: [] });
  await f.model.listRuntimeModels("pi"); assert.equal(f.model.getSnapshot().runtimeBlocked, true);
  const old = defer(); f.handlers["workspace.runtime.listModels"] = () => old.promise;
  const oldRequest = assert.rejects(f.model.listRuntimeModels("pi"), /stale failure/);
  f.handlers["workspace.runtime.listModels"] = () => ({ runtimeId: "pi", revision: 2, selectedModelId: "ready", models: [{ id: "ready", label: "Ready" }] });
  await f.model.listRuntimeModels("pi");
  old.reject(new Error("stale failure")); await oldRequest;
  assert.equal(f.model.getSnapshot().runtimeBlocked, false);
});

test("a failed rescan keeps drafts blocked until model inventory recovers", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("Keep during rescan");
  f.handlers["workspace.runtime.detect"] = () => { throw new Error("fixture detection failed"); };
  await assert.rejects(f.model.detectRuntimes(), /fixture detection failed/);
  assert.equal(f.model.getSnapshot().runtimeBlocked, true);
  await f.model.send(); assert.equal(f.model.getSnapshot().draft, "Keep during rescan");
  assert.equal(f.calls.some(row => row.method === "workspace.session.send"), false);
});

test("a failed rescan cannot be cleared by an earlier inventory success", async () => {
  const f = fixture(), pending = defer(); await f.ready();
  f.handlers["workspace.runtime.listModels"] = () => pending.promise;
  const old = f.model.listRuntimeModels("pi");
  f.handlers["workspace.runtime.detect"] = () => { throw new Error("fixture scan failed"); };
  await assert.rejects(f.model.detectRuntimes(), /fixture scan failed/);
  pending.resolve({ runtimeId: "pi", revision: 1, selectedModelId: "old", models: [{ id: "old", label: "Old inventory" }] });
  await old;
  assert.equal(f.model.getSnapshot().runtimeBlocked, true);
});
test("this bot's runtime and model actions use Workspace RPC with the exact agent fence", async () => {
  const f=fixture();await f.ready();
  const agent={...agents[1],configRevision:4,agentEpoch:2};
  f.handlers["workspace.snapshot"]=()=>({...snapshot(),agents:agents.map(row=>row.agentId===agent.agentId?{...agent,runtime:{id:"codex",label:"Codex",available:true}}:row)});
  f.handlers["workspace.runtime.listModels"]=()=>({runtimeId:"codex",revision:7,selectedModelId:null,models:[{id:"gpt-6",label:"GPT-6"}]});
  assert.equal((await f.model.listRuntimeModels("codex")).models[0].id,"gpt-6");
  await f.model.setAgentRuntime(agent,"codex");
  await f.model.selectRuntimeModel("codex","gpt-6",7);
  await f.model.updateAgentPersona(agent,{displayName:"Coder",avatar:""});
  assert.deepEqual(f.calls.filter(row=>["workspace.agents.setRuntime","workspace.runtime.selectModel","workspace.agents.updatePersona"].includes(row.method)).map(row=>[row.method,row.params]),[
    ["workspace.agents.setRuntime",{workspaceId:"A",expectedGeneration:"generation-1",agentId:"coder",runtimeId:"codex",configRevision:4,agentEpoch:2}],
    ["workspace.runtime.selectModel",{workspaceId:"A",expectedGeneration:"generation-1",runtimeId:"codex",modelId:"gpt-6",expectedRevision:7}],
    ["workspace.agents.updatePersona",{workspaceId:"A",expectedGeneration:"generation-1",agentId:"coder",input:{profile:{displayName:"Coder",avatar:""}},configRevision:4,agentEpoch:2}],
  ]);
});
test("refresh replaces replying with a stopped task checkpoint even at the same transport revision, without resending", async () => {
  const f=fixture();await f.ready();
  for(const state of ["running","draining"]) {
    f.handlers["workspace.snapshot"]=()=>({...snapshot(),conversation:{...snapshot().conversation,state,taskState:"running",revision:5}});
    await f.model.refresh();assert.equal(workspaceConversationReplying(f.model.getSnapshot().workspace.conversation),true);
    f.handlers["workspace.snapshot"]=()=>({...snapshot(),conversation:{...snapshot().conversation,state,taskState:"blocked",revision:5,blockReason:"Synthetic budget ceiling"}});
    await f.model.refresh();const conversation=f.model.getSnapshot().workspace.conversation;
    assert.equal(workspaceConversationReplying(conversation),false);assert.equal(workspaceRecoveryState(conversation),"blocked");
    assert.equal(conversation.blockReason,"Synthetic budget ceiling");assert.equal(conversation.state,state,"physical draining must remain locked");
  }
  assert.equal(f.calls.some(call=>/\.send$|\.resume$/.test(call.method)),false);
});
test("empty startup lists only; never selects the first Workspace", async () => {
  const f = fixture(); await f.model.loadDirectory(); assert.equal(f.model.getSnapshot().workspaceId, null);
  await f.model.selectWorkspace("foreign"); assert.equal(f.calls.some(call => call.method === "workspace.select"), false);
});
test("pending inheritance is visible without claiming deletion, completion or retrying import",async()=>{
  const f=fixture();f.handlers["workspace.select"]=params=>({...snapshot(params.workspaceId),...(params.workspaceId==="A"?{inheritance:{state:"pending",handoff:false}}:{})});await f.ready();
  assert.equal(f.model.getSnapshot().syncNotice,"ws.notice.inheritancePending");
  assert.equal(f.model.getSnapshot().workspace.agents.length,2);assert.equal(f.calls.some(row=>/import|migration/.test(row.method)),false);
  await f.model.selectWorkspace("B");assert.equal(f.model.getSnapshot().workspace.workspaceId,"B");assert.equal(f.model.getSnapshot().syncNotice,"");
});
test("rolled-back inheritance explains why automatic restart will not repeat it",async()=>{
  const f=fixture();f.handlers["workspace.select"]=()=>({...snapshot(),inheritance:{state:"rolled_back",handoff:false}});await f.ready();
  assert.equal(f.model.getSnapshot().syncNotice,"ws.notice.inheritanceRolledBack");
});
test("a delayed directory cannot dispatch a stale Workspace mutation", async () => {
  const f = fixture(), old = defer(); let count = 0;
  f.handlers["workspace.list"] = () => ++count === 1 ? old.promise : directory;
  const first = f.model.selectWorkspace("A"); await f.model.selectWorkspace("B"); old.resolve(directory); await first;
  assert.deepEqual(f.calls.filter(call => call.method === "workspace.select").map(call => call.params.workspaceId), ["B"]);
});
test("A→B→A ignores old snapshots and immediately hides old history", async () => {
  const f = fixture(), old = defer(); let count = 0;
  f.handlers["workspace.select"] = p => p.workspaceId === "A" && ++count === 1 ? old.promise : snapshot(p.workspaceId);
  const first = f.model.selectWorkspace("A"); await tick(); await f.model.selectWorkspace("B");
  const third = f.model.selectWorkspace("A"); assert.equal(f.model.getSnapshot().workspace, null); await third;
  old.resolve({ ...snapshot(), label: "obsolete" }); await first; assert.equal(f.model.getSnapshot().workspace.label, "A");
});
test("Workspace, resource generation and Agent each isolate drafts", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("A main"); await f.model.selectAgent("coder");
  assert.equal(f.model.getSnapshot().draft, ""); f.model.setDraft("A coder"); await f.model.selectWorkspace("B"); f.model.setDraft("B main");
  await f.model.selectWorkspace("A"); assert.equal(f.model.getSnapshot().draft, "A main");
  await f.model.selectAgent("coder"); assert.equal(f.model.getSnapshot().draft, "A coder");
  f.handlers["workspace.snapshot"] = () => snapshot("A", "coder", "new-generation"); await f.model.refresh(); assert.equal(f.model.getSnapshot().draft, "");
});
test("Agent transition keeps roster but never displays the prior transcript", async () => {
  const f = fixture(); await f.ready(); const old = defer(); f.handlers["workspace.agent.select"] = () => old.promise;
  const change = f.model.selectAgent("coder"); assert.deepEqual(f.model.getSnapshot().roster, agents); assert.equal(f.model.getSnapshot().workspace, null);
  old.resolve(snapshot("A", "coder")); await change; assert.equal(f.model.getSnapshot().agentId, "coder");
});
test("typing is local, and double submission sends exactly one nonce", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("hello"); assert.equal(f.calls.some(call => call.method === "workspace.session.send"), false);
  const wait = defer(); f.handlers["workspace.session.send"] = () => wait.promise;
  const first = f.model.send(); await f.model.send(); assert.equal(f.calls.filter(call => call.method === "workspace.session.send").length, 1);
  wait.resolve({ runId: "run" }); await first; assert.equal(f.model.getSnapshot().draft, "");
});
test("unknown outcome verifies the original nonce read-only, never retries a mutation", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("original"); f.handlers["workspace.session.send"] = () => { throw new Error("timeout"); };
  await f.model.send(); assert.equal(f.model.getSnapshot().pendingUnknown, true); f.model.setDraft("new draft"); await f.model.send();
  assert.equal(f.calls.filter(call => call.method === "workspace.session.send").length, 1);
  f.handlers["workspace.session.receipt"] = p => ({ ...p, resourceGeneration: p.expectedGeneration, state: "accepted", runId: "run", reason: null });
  await f.model.verifyPending();
  const sends = f.calls.filter(call => call.method === "workspace.session.send"); assert.equal(sends.length, 1);
  assert.deepEqual(f.calls.find(call => call.method === "workspace.session.receipt").params,
    { workspaceId: "A", expectedGeneration: "generation-1", agentId: "main", requestId: sends[0].params.requestId });
  assert.equal(f.model.getSnapshot().draft, "new draft"); assert.equal(f.model.getSnapshot().pendingUnknown, false);
});
test("an in-flight A send cannot repaint B and has no B retry authority", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("A body"); const wait = defer(); f.handlers["workspace.session.send"] = () => wait.promise;
  const first = f.model.send(); await f.model.selectWorkspace("B"); wait.reject(new Error("unknown")); await first;
  assert.equal(f.model.getSnapshot().workspaceId, "B"); assert.equal(f.model.getSnapshot().pendingUnknown, false);
  await f.model.selectWorkspace("A"); assert.equal(f.model.getSnapshot().pendingUnknown, true);
});
test("an old generation send completion cannot clear a new generation draft", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("old"); const wait = defer(); f.handlers["workspace.session.send"] = () => wait.promise;
  const send = f.model.send(); f.handlers["workspace.snapshot"] = () => snapshot("A", "main", "new"); await f.model.refresh(); f.model.setDraft("new");
  wait.resolve({}); await send; assert.equal(f.model.getSnapshot().draft, "new"); assert.equal(f.model.getSnapshot().workspace.resourceGeneration, "new");
});
test("A→B→A settles the exact pending nonce instead of leaving sending stuck", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("original"); const wait = defer(); f.handlers["workspace.session.send"] = () => wait.promise;
  const send = f.model.send(); await f.model.selectWorkspace("B"); await f.model.selectWorkspace("A"); f.model.setDraft("new draft");
  assert.equal(f.model.getSnapshot().sending, true); wait.resolve({}); await send;
  assert.equal(f.model.getSnapshot().sending, false); assert.equal(f.model.getSnapshot().draft, "new draft");
});
test("notifications during refresh are coalesced, not lost at final completion", async () => {
  const f = fixture(); await f.ready(); const first = defer(); let count = 0;
  f.handlers["workspace.snapshot"] = () => ++count === 1 ? first.promise : snapshot();
  const refresh = f.model.refresh(), joinedOne = f.model.refresh(), joinedTwo = f.model.refresh();
  first.resolve({ ...snapshot(), conversation: { ...snapshot().conversation, state: "running" } }); await refresh; await tick();
  await Promise.all([joinedOne, joinedTwo]);
  assert.equal(count, 2); assert.equal(f.model.getSnapshot().workspace.conversation.state, "completed");
});
test("coalesced refresh callers wait for the actual snapshot instead of returning against stale state", async () => {
  const f = fixture(); await f.ready(); const wait = defer(); let joined = false;
  f.handlers["workspace.snapshot"] = () => wait.promise;
  const first = f.model.refresh(), second = f.model.refresh().then(() => { joined = true; });
  await tick(); assert.equal(joined, false);
  wait.resolve({ ...snapshot(), label: "actually refreshed" }); await Promise.all([first, second]);
  assert.equal(f.model.getSnapshot().workspace.label, "actually refreshed");
});
function largeOverviewFixture() {
  const f = fixture();
  const roster = [agents[0], ...Array.from({length:142}, (_, index) => ({...agents[1],agentId:`colleague-${index}`}))];
  const large = (workspaceId = 'A', agentId = 'main', generation = 'generation-1') => ({...snapshot(workspaceId,agentId,generation),agents:roster});
  f.handlers['workspace.select'] = p => large(p.workspaceId);
  f.handlers['workspace.snapshot'] = p => large(p.workspaceId,p.agentId);
  return {...f,large};
}
test('unscoped notifications refresh all 142 colleagues with at most four overview reads at once', async () => {
  const f = largeOverviewFixture(); await f.ready();
  let active = 0, peak = 0, reads = 0, revision = 0;
  const staleCard = {id:'obsolete',workspaceId:'A',resourceGeneration:'generation-1',agentId:'colleague-141'};
  f.handlers['workspace.snapshot'] = async p => {
    active++;peak=Math.max(peak,active);reads++;await tick();active--;
    const value=f.large(p.workspaceId,p.agentId);
    return {...value,approvals:revision===0&&p.agentId===staleCard.agentId?[staleCard]:[],
      conversation:{...value.conversation,revision}};
  };
  const initial = await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  assert.equal(initial.snapshots.length,143);assert.equal(initial.incomplete,false);assert.equal(reads,142);assert.equal(peak,4);
  assert.deepEqual(initial.snapshots.find(row=>row.selectedAgentId===staleCard.agentId).approvals,[staleCard]);
  f.model.workspaceChanged('foreign');await tick();
  await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  assert.equal(reads,142,'Foreign notifications cannot invalidate this Workspace');
  revision=1;
  for(let i=0;i<200;i++)f.model.workspaceChanged('A');
  await f.model.refresh();await tick();
  const before=reads, latest=await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  assert.equal(reads-before,142,'A notification without an agent ID must refresh every background colleague');
  assert.equal(latest.snapshots.length,143);assert.equal(latest.incomplete,false);
  assert.ok(latest.snapshots.every(row=>row.conversation.revision===1&&row.approvals.length===0));
  assert.ok(before<=144,'The notification burst needs at most an active refresh and a trailing one');
  assert.equal(peak,4);
  const refreshed=reads;await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  assert.equal(reads,refreshed,'A completed refresh clears the dirty rows');
  assert.equal(f.calls.some(row=>/\.send$|\.resume$|approval\.respond/.test(row.method)),false);
});
test('targeted background changes refresh only that colleague and retain urgent approval cards', async () => {
  const f=largeOverviewFixture();await f.ready();await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  const card={id:'urgent',workspaceId:'A',resourceGeneration:'generation-1',agentId:'colleague-141'};
  f.handlers['workspace.snapshot']=p=>({...f.large(p.workspaceId,p.agentId),approvals:p.agentId===card.agentId?[card]:[]});
  f.model.workspaceChanged('foreign',card.agentId);f.model.workspaceChanged('A',card.agentId);await f.model.refresh();await tick();
  const before=f.calls.length, result=await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  assert.deepEqual(f.calls.slice(before).map(row=>row.params.agentId),[card.agentId]);
  assert.deepEqual(result.snapshots.find(row=>row.selectedAgentId===card.agentId).approvals,[card]);
  assert.equal(result.incomplete,false);
});
for (const agentId of [undefined,'coder']) test(`a ${agentId?'targeted':'Workspace-wide'} change during a coalesced overview read is fetched again`, async () => {
  const f=fixture();await f.ready();const wait=defer();let count=0;
  f.handlers['workspace.snapshot']=p=>p.agentId==='coder'&&++count===1?wait.promise:snapshot(p.workspaceId,p.agentId);
  const first=f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  f.model.workspaceChanged('A',agentId);await f.model.refresh();await tick();
  const joined=f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  wait.resolve({...snapshot('A','coder'),label:'outdated'});await first;
  const latest=await joined;assert.equal(count,2);assert.equal(latest.snapshots.find(row=>row.selectedAgentId==='coder').label,'A');assert.equal(latest.incomplete,false);
});
test('unchanged colleague IDs reuse overview reads while roster metadata remains current', async () => {
  const f=largeOverviewFixture();await f.ready();await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  const roster=f.large().agents.map(agent=>({...agent,state:'busy',identity:{displayName:`Updated ${agent.agentId}`,title:'Updated title'},
    runtime:{...agent.runtime,label:'Updated runtime',available:false}}));
  f.handlers['workspace.snapshot']=p=>({...f.large(p.workspaceId,p.agentId),agents:roster});
  await f.model.refresh();const before=f.calls.length;
  const result=await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  assert.equal(f.calls.length,before,'Metadata changes must not reread all private conversations');
  assert.deepEqual(f.model.getSnapshot().roster,roster);assert.deepEqual(result.snapshots[0].agents,roster);
  assert.equal(result.snapshots.length,143);assert.equal(result.incomplete,false);
});
test('adding, reordering and removing colleague IDs invalidate the overview within the same generation', async () => {
  const f=fixture();await f.ready();await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  const extra={...agents[1],agentId:'ops'};
  for(const [index,roster] of [[...agents,extra],[agents[0],extra,agents[1]],[agents[0],extra]].entries()) {
    f.handlers['workspace.snapshot']=p=>{const value=snapshot(p.workspaceId,p.agentId);return {...value,agents:roster,conversation:{...value.conversation,revision:index+1}};};
    await f.model.refresh();const before=f.calls.length;
    const result=await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
    const expected=roster.filter(agent=>agent.agentId!=='main').map(agent=>agent.agentId);
    assert.deepEqual(f.calls.slice(before).map(row=>row.params.agentId),expected);
    assert.deepEqual(result.snapshots.map(row=>row.selectedAgentId),['main',...expected]);
    assert.ok(result.snapshots.every(row=>row.resourceGeneration==='generation-1'&&row.conversation.revision===index+1));
    assert.equal(result.incomplete,false);
  }
});
test('switching Workspace stops queued overview reads and cannot cache late foreign snapshots', async () => {
  const f=largeOverviewFixture();await f.ready();const wait=defer();let readsA=0;
  f.handlers['workspace.snapshot']=p=>p.workspaceId==='A'?(readsA++,wait.promise):f.large(p.workspaceId,p.agentId);
  const first=f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});const refused=assert.rejects(first,/Overview view changed/);
  assert.equal(readsA,4);await f.model.selectWorkspace('B');
  wait.resolve(f.large('A','colleague-0'));await refused;assert.equal(readsA,4,'Unsent old-scope reads must stop');
  const latest=await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});assert.equal(latest.snapshots.length,143);assert.ok(latest.snapshots.every(row=>row.workspaceId==='B'));
});
test('manual overview refresh invalidates cached rows and failed or foreign reads stay incomplete', async () => {
  const f=fixture();await f.ready();await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  f.model.invalidateOverview();f.handlers['workspace.snapshot']=p=>snapshot('foreign',p.agentId);
  const result=await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});assert.equal(result.incomplete,true);assert.ok(result.snapshots.every(row=>row.workspaceId==='A'));
  f.handlers['workspace.snapshot']=p=>snapshot('A',p.agentId);assert.equal((await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true})).incomplete,false);
});
test('roster and generation changes discard old overview data instead of retaining removed colleagues', async () => {
  const f=fixture();await f.ready();await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  const fresh=p=>({...snapshot('A',p.agentId,'generation-2'),agents:[agents[0]]});
  f.handlers['workspace.snapshot']=fresh;await f.model.refresh();
  const result=await f.model.readOverview(f.model.getSnapshot().workspace, {reuseUnchanged:true});
  assert.equal(result.snapshots.length,1);assert.equal(result.snapshots[0].resourceGeneration,'generation-2');assert.equal(result.incomplete,false);
});
test("stale or foreign approval cards never dispatch", async () => {
  const f = fixture(); await f.ready(); const card = { id: "approval", workspaceId: "A", resourceGeneration: "generation-1", agentId: "main" };
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), approvals: [card] }); await f.model.refresh();
  for (const invalid of [{ ...card, workspaceId: "B" }, { ...card, agentId: "coder" }, { ...card, resourceGeneration: "old" }, { ...card, id: "old" }]) await f.model.respond(invalid, true);
  assert.equal(f.calls.some(call => call.method === "workspace.approval.respond"), false);
  await f.model.respond(card, true); assert.equal(f.calls.filter(call => call.method === "workspace.approval.respond").length, 1);
});
test("an edited colleague draft is sent only with the exact current approval", async () => {
  const f = fixture(); await f.ready();
  const draft = { username: "video-owner", displayName: "Video Owner", title: "Video lead", instructions: "Manage video work.",
    project: "Project: /known/video", runtimeId: "pi", permissionTier: "controlled" };
  const card = { id: "video-card", workspaceId: "A", resourceGeneration: "generation-1", agentId: "main", kind: "agent_create", draft };
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), approvals: [card] }); await f.model.refresh();
  await f.model.respond({ ...card, id: "foreign" }, true, draft);
  assert.equal(f.calls.some(call => call.method === "workspace.approval.respond"), false);
  await f.model.respond(card, true, draft);
  const calls = f.calls.filter(call => call.method === "workspace.approval.respond");
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].params.draft, draft);
});
test("read-only refresh never sends/resumes; missing connection refuses execution", async () => {
  const f = fixture(); await f.ready(); f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), connections: { revision: 0, defaultConnectionId: null, connections: [] } });
  await f.model.refresh(); f.model.setDraft("hello"); await f.model.send(); await f.model.send(true);
  assert.equal(f.calls.some(call => call.method.startsWith("workspace.session.")), false); assert.equal(f.model.getSnapshot().error,"ws.notice.syntheticRequired");
});
test("real mode is bound to native attachment and never accepts a synthetic directory or transcript", async () => {
  const calls = [], handlers = { "workspace.list": () => ({ revision: 1, activeWorkspaceId: null, workspaces: [], syntheticOnly: true }) };
  const rpc = { async request(method, params) { calls.push({ method, params }); return handlers[method](); } };
  const model = new WorkspaceDevModel(rpc, () => "nonce", false);
  await assert.rejects(model.loadDirectory(), { messageKey: "ws.notice.modeMismatch" });
  assert.equal(model.getSnapshot().directory, null);
  handlers["workspace.list"] = () => ({ revision: 1, activeWorkspaceId: null, workspaces: [{ workspaceId: "A", active: true }], syntheticOnly: false, executionMode: "ark-real-key" });
  await model.loadDirectory(); handlers["workspace.select"] = () => snapshot();
  await model.selectWorkspace("A"); assert.equal(model.getSnapshot().workspace, null);
  assert.equal(model.getSnapshot().error,"ws.notice.invalidView");
});
test("transport ACK expiry reconciles an accepted background run with one read, not a failed task or resend", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("hello");
  f.handlers["workspace.session.send"] = () => { throw new WorkspaceRpcWaitError("workspace.session.send"); };
  f.handlers["workspace.session.receipt"] = p => ({ ...p, resourceGeneration: p.expectedGeneration, state: "accepted", runId: "original-run", reason: null });
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, runId: "original-run", state: "running", taskState: "running" } });
  await f.model.send(); const view = f.model.getSnapshot();
  assert.equal(view.workspace.conversation.state, "running"); assert.equal(view.error, ""); assert.equal(view.pendingUnknown, false); assert.equal(view.draft, "");
  assert.equal(f.calls.filter(c => c.method === "workspace.session.send").length, 1);
  assert.equal(f.calls.filter(c => c.method === "workspace.session.receipt").length, 1);
  assert.equal(f.calls.find(c => c.method === "workspace.session.send").params.source, "ui");
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, runId: "original-run", state: "completed", taskState: "completed", completion: { state: "verified" } } });
  await f.model.refresh(); assert.equal(f.model.getSnapshot().workspace.conversation.completion.state, "verified");
  assert.equal(f.calls.filter(c => c.method === "workspace.session.send").length, 1);
});
test("read-only refresh expiry retains known running state and uses a neutral sync status", async () => {
  const f = fixture(); await f.ready();
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "running" } }); await f.model.refresh();
  f.handlers["workspace.snapshot"] = () => { throw new WorkspaceRpcWaitError("workspace.snapshot"); }; await f.model.refresh();
  assert.equal(f.model.getSnapshot().workspace.conversation.state, "running"); assert.equal(f.model.getSnapshot().error, "");
  assert.equal(f.model.getSnapshot().syncNotice, "ws.notice.syncing"); assert.equal(f.calls.some(c => c.method.startsWith("workspace.session.")), false);
  f.handlers["workspace.snapshot"] = () => snapshot(); await f.model.refresh(); assert.equal(f.model.getSnapshot().syncNotice, "");
});
test("unknown receipt and repeated verification never send or auto-resume again", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("original");
  f.handlers["workspace.session.send"] = () => { throw new WorkspaceRpcWaitError("workspace.session.send"); };
  f.handlers["workspace.session.receipt"] = p => ({ ...p, resourceGeneration: p.expectedGeneration, state: "unknown", runId: null, reason: null });
  await f.model.send(); await f.model.verifyPending(); await f.model.send();
  assert.equal(f.model.getSnapshot().pendingUnknown, true); assert.equal(f.model.getSnapshot().draft, "original");
  assert.equal(f.calls.filter(c => c.method === "workspace.session.send").length, 1); assert.equal(f.calls.some(c => c.method === "workspace.session.resume"), false);
});
test("foreign/generation receipts cannot settle or repaint a new view", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("old");
  f.handlers["workspace.session.send"] = () => { throw new WorkspaceRpcWaitError("workspace.session.send"); };
  f.handlers["workspace.session.receipt"] = p => ({ ...p, resourceGeneration: "other-generation", state: "accepted", runId: "foreign", reason: null });
  await f.model.send(); assert.equal(f.model.getSnapshot().pendingUnknown, true); assert.equal(f.model.getSnapshot().draft, "old");
  const wait = defer(); f.handlers["workspace.session.receipt"] = () => wait.promise;
  const check = f.model.verifyPending(); await f.model.selectWorkspace("B"); f.model.setDraft("B draft");
  wait.resolve({ workspaceId: "A", agentId: "main", resourceGeneration: "generation-1", requestId: "nonce-1", state: "accepted", runId: "original", reason: null }); await check;
  assert.equal(f.model.getSnapshot().workspaceId, "B"); assert.equal(f.model.getSnapshot().draft, "B draft");
});
test("exhausted resume button/typed continue has no mutation and startup reads never resume", async () => {
  const f = fixture(); await f.ready();
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "blocked", resumeAdmission: { allowed: false, reason: "run_tokens" } } });
  await f.model.refresh(); await f.model.send(true); f.model.setDraft("/continue"); await f.model.send();
  assert.equal(f.calls.some(c => c.method.startsWith("workspace.session.")), false);
  assert.equal(f.model.getSnapshot().error, "ws.notice.resumeBudget");
});
test("typed continuation and the resume action refuse connection failures without requests, nonces or draft loss", async () => {
  for (const patch of [
    { resumeAdmission: { allowed: false, reason: "connection_model_unavailable" } },
    { resumeAdmission: { allowed: false, reason: "connection_auth_required" } },
    { resumeAdmission: { allowed: false, reason: "connection_quota_exhausted" } },
    { blockReason: "[openai error] 404 The requested model does not support the agent plan feature" },
  ]) {
    const f = fixture();await f.ready();
    f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "blocked", ...patch } });
    await f.model.refresh();const history = structuredClone(f.model.getSnapshot().workspace.conversation.history);
    await f.model.send(true);f.model.setDraft("/continue");await f.model.send();await f.model.send();
    assert.equal(f.calls.some(c => c.method.startsWith("workspace.session.")), false);
    assert.equal(f.model.getSnapshot().error, "ws.notice.resumeConnection");assert.equal(f.model.getSnapshot().draft, "/continue");
    assert.deepEqual(f.model.getSnapshot().workspace.conversation.history, history);assert.equal(f.model.getSnapshot().pendingUnknown, false);
  }
});
test("explicit server refusal is not marked unknown or retried", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("/continue");
  f.handlers["workspace.session.resume"] = () => { throw Object.assign(new Error("budget refused"), { code: -32602 }); };
  await f.model.send(); assert.equal(f.model.getSnapshot().pendingUnknown, false); assert.equal(f.model.getSnapshot().draft, "/continue");
  assert.equal(f.calls.filter(c => c.method === "workspace.session.resume").length, 1); assert.equal(f.calls.some(c => c.method === "workspace.session.receipt"), false);
});

test("rate-window quota errors allow one explicit resume instead of being mistaken for exhausted allowance", async () => {
  for (const suffix of ["", " — the provider reported this account allowance or balance is exhausted; select another authorized connection or wait for its reset"]) {
    const f = fixture();await f.ready();
    f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "blocked",
      blockReason: `[openai error] 429 exceeded your requests per minute quota${suffix}`, resumeAdmission: { allowed: true, reason: null } } });
    await f.model.refresh();assert.equal(f.calls.some(call => call.method.startsWith("workspace.session.")), false);
    f.model.setDraft("/continue");await f.model.send();
    assert.equal(f.calls.filter(call => call.method === "workspace.session.resume").length, 1);
    assert.notEqual(f.model.getSnapshot().error, "ws.notice.resumeConnection");
  }
});

test("dismissRecovery / clearConversationResume suppress Soft Dark resume for the current run only", async () => {
  const f = fixture();
  f.handlers["workspace.select"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "blocked", taskState: "blocked",
    runId: "run-old", taskId: "task-old", history: [{ role: "user", content: "hi" }], resumeAdmission: { allowed: true, reason: null }, blockReason: "stop" } });
  await f.ready();
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, null);
  f.model.dismissRecovery();
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, "run:run-old");
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "blocked", taskState: "blocked",
    runId: "run-old", taskId: "task-old", history: [{ role: "user", content: "hi" }], resumeAdmission: { allowed: true, reason: null }, blockReason: "stop" } });
  await f.model.refresh();
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, "run:run-old");
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "blocked", taskState: "blocked",
    runId: "run-new", taskId: "task-new", history: [{ role: "user", content: "next" }], resumeAdmission: { allowed: true, reason: null }, blockReason: "stop" } });
  await f.model.refresh();
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, null);
  f.model.clearConversationResume();
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, "run:run-new");
});

test("a non-resume send dismisses the unfinished run so Soft Dark does not keep forcing continue", async () => {
  const f = fixture();
  f.handlers["workspace.select"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "blocked", taskState: "blocked",
    runId: "run-blocked", taskId: "task-blocked", history: [{ role: "user", content: "hi" }], resumeAdmission: { allowed: false, reason: "run_tokens" }, blockReason: "budget" } });
  await f.ready();
  f.model.setDraft("start fresh");
  const wait = defer();
  f.handlers["workspace.session.send"] = () => wait.promise;
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, state: "running", taskState: "running",
    runId: "run-fresh", history: [{ role: "user", content: "start fresh" }] } });
  const send = f.model.send(false);
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, "run:run-blocked");
  wait.resolve({ runId: "run-fresh" });
  await send;
  assert.equal(f.model.getSnapshot().workspace.conversation.runId, "run-fresh");
});

for (const selectedAgentId of ["main", "coder"]) for (const restart of ["keep", "fresh"]) test("Desk-only " + restart + " isolates local state for " + selectedAgentId + " without a Core restart", async () => {
  const f = fixture();
  let rows = agents.map(row => ({ ...row, configRevision: 4, agentEpoch: 2 }));
  let history = [{ role: "user", content: "retained history" }, { role: "assistant", text: "old reply", tools: [] }];
  const current = agentId => ({ ...snapshot("A", agentId), agents: rows,
    conversation: { ...snapshot("A", agentId).conversation, state: "blocked", taskId: "task-old", runId: "run-old", history } });
  f.handlers["workspace.select"] = () => current(selectedAgentId);
  f.handlers["workspace.agent.select"] = ({ agentId }) => current(agentId);
  f.handlers["workspace.snapshot"] = ({ agentId }) => current(agentId);
  f.handlers["workspace.agents.setRuntime"] = ({ agentId, runtimeId }) => {
    rows = rows.map(row => row.agentId === agentId ? { ...row, configRevision: 5, runtime: { id: runtimeId, label: runtimeId, available: true } } : row);
    return {};
  };
  await f.ready();
  f.model.setDraft("target draft");
  const otherId = selectedAgentId === "main" ? "coder" : "main";
  await f.model.selectAgent(otherId); f.model.setDraft("other draft"); await f.model.selectAgent(selectedAgentId);
  await f.model.setAgentRuntime(rows.find(row => row.agentId === selectedAgentId), "codex", restart);
  const view = f.model.getSnapshot();
  assert.equal(view.draft, restart === "fresh" ? "" : "target draft");
  assert.equal(view.localHistoryStart, restart === "fresh" ? 2 : 0);
  assert.deepEqual(view.workspace.conversation.history, history, "Core history is untouched");
  assert.equal(view.workspace.conversation.sessionId, "A-" + selectedAgentId);
  assert.equal(view.dismissedRecoveryIdentity, restart === "fresh" ? "run:run-old" : null);
  await f.model.selectAgent(otherId); assert.equal(f.model.getSnapshot().draft, "other draft"); assert.equal(f.model.getSnapshot().localHistoryStart, 0);
  await f.model.selectAgent(selectedAgentId);
  assert.equal(f.model.getSnapshot().draft, restart === "fresh" ? "" : "target draft");
  assert.equal(f.model.getSnapshot().localHistoryStart, restart === "fresh" ? 2 : 0);
  history = [...history, { role: "user", content: "new task" }];
  await f.model.refresh();
  assert.equal(f.model.getSnapshot().workspace.conversation.history.slice(f.model.getSnapshot().localHistoryStart).at(-1).content, "new task");
  history = [{ role: "user", content: "replacement conversation" }];
  await f.model.refresh(); assert.equal(f.model.getSnapshot().localHistoryStart, 0, "a replaced transcript is not hidden by an old offset");
  const writes = f.calls.filter(row => row.method === "workspace.agents.setRuntime");
  assert.equal(writes.length, 1);
  assert.deepEqual(Object.keys(writes[0].params).sort(), ["agentEpoch", "agentId", "configRevision", "expectedGeneration", "runtimeId", "workspaceId"]);
  assert.equal(f.calls.some(row => /restart|workspace\.session\.(send|resume)|connection\.select/.test(row.method)), false);
});

test("failed or stale runtime mutation preserves local conversation and draft", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("keep me");
  f.handlers["workspace.agents.setRuntime"] = () => { throw new Error("binding refused"); };
  await assert.rejects(f.model.setAgentRuntime({ ...agents[0], configRevision: 2, agentEpoch: 1 }, "codex", "fresh"), /binding refused/);
  assert.equal(f.model.getSnapshot().draft, "keep me"); assert.equal(f.model.getSnapshot().localHistoryStart, 0);
  const wait = defer(); f.handlers["workspace.agents.setRuntime"] = () => wait.promise;
  const changed = f.model.setAgentRuntime({ ...agents[0], configRevision: 2, agentEpoch: 1 }, "codex", "fresh");
  await f.model.selectAgent("coder"); f.model.setDraft("other draft");
  wait.resolve({}); await assert.rejects(changed, /scopeChanged/);
  assert.equal(f.model.getSnapshot().draft, "other draft"); assert.equal(f.model.getSnapshot().localHistoryStart, 0);
});

test("fresh refuses active work and pending interaction before submitting a binding", async () => {
  for (const extra of [{ state: "running" }, { state: "draining" }, { pendingQuestion: { id: "question" } }, { pendingInteractions: [{ requestId: "ask" }] }]) {
    const f = fixture();
    f.handlers["workspace.select"] = () => ({ ...snapshot(), conversation: { ...snapshot().conversation, ...extra } });
    await f.ready(); f.model.setDraft("retain");
    await assert.rejects(f.model.setAgentRuntime({ ...agents[0], configRevision: 2, agentEpoch: 1 }, "codex", "fresh"), /scopeChanged/);
    assert.equal(f.calls.some(row => row.method === "workspace.agents.setRuntime"), false);
    assert.equal(f.model.getSnapshot().draft, "retain");
  }
});

test("binding in flight fences sends and composer edits without locking another colleague", async () => {
  const f = fixture(); await f.ready(); f.model.setDraft("confirmed draft");
  const wait = defer(); f.handlers["workspace.agents.setRuntime"] = () => wait.promise;
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), agents: [{ ...agents[0], runtime: { id: "codex", label: "Codex", available: true } }, agents[1]] });
  const applying = f.model.setAgentRuntime({ ...agents[0], configRevision: 2, agentEpoch: 1 }, "codex", "fresh");
  assert.equal(f.model.getSnapshot().runtimeChanging, true);
  f.model.setDraft("too late"); await f.model.send();
  assert.equal(f.model.getSnapshot().draft, "confirmed draft");
  assert.equal(f.calls.some(row => row.method === "workspace.session.send"), false);
  await assert.rejects(f.model.setAgentRuntime({ ...agents[0], configRevision: 2, agentEpoch: 1 }, "codex", "keep"), /scopeChanged/);
  wait.resolve({}); await applying;
  assert.equal(f.model.getSnapshot().runtimeChanging, false); assert.equal(f.model.getSnapshot().draft, "");
});

test("Retry of a native failure keeps the original task, colleague, runtime and draft without rebinding", async () => {
  for (const agentId of ["main", "coder"]) for (const code of ["project_not_trusted", "runtime_auth_required", "command_failed", "timeout"]) {
    const f = fixture(); await f.ready(); if (agentId !== "main") await f.model.selectAgent(agentId);
    const original = { ...snapshot("A", agentId), agents: agents.map(agent => ({ ...agent, runtime: { id: "codex", label: "Codex", available: true } })), runtimeOptions: [{ id: "codex", available: true }],
      conversation: { ...snapshot("A", agentId).conversation, state: "blocked", taskState: "blocked", taskId: "unfinished", runId: "original-run", history: [{ role: "user", content: "finish the work" }], blockReason: `codex Runtime failed (${code}); no fallback was selected`, resumeAdmission: { allowed: true } } };
    f.handlers["workspace.snapshot"] = () => original; await f.model.refresh(); f.model.setDraft("Keep this next message");
    const before = f.calls.length; await f.model.send(true);
    const writes = f.calls.slice(before).filter(call => call.method !== "workspace.snapshot");
    assert.deepEqual(writes.map(call => call.method), ["workspace.session.resume"]);
    assert.equal(writes[0].params.agentId, agentId); assert.equal(writes[0].params.message, "/continue");
    assert.equal(f.model.getSnapshot().draft, "Keep this next message");
    assert.equal(f.model.getSnapshot().workspace.conversation.taskId, "unfinished");
    assert.equal(f.model.getSnapshot().workspace.agents.find(agent => agent.agentId === agentId).runtime.id, "codex");
  }
});

test("private Codex login guidance is a scoped read, rejects stale replies and never starts a login or task", async () => {
  const f = fixture(); await f.ready();
  f.handlers["workspace.runtime.loginInstructions"] = () => ({ runtimeId: "codex", shell: "posix", command: "env CODEX_HOME='/private/fixture' '/registered/codex' login" });
  const before = f.calls.length; const result = await f.model.codexLoginInstructions();
  assert.ok(result.command.endsWith(" login"));
  assert.deepEqual(f.calls.slice(before), [{ method: "workspace.runtime.loginInstructions", params: { workspaceId: "A", expectedGeneration: "generation-1", runtimeId: "codex" } }]);
  const pending = defer(); f.handlers["workspace.runtime.loginInstructions"] = () => pending.promise;
  const request = f.model.codexLoginInstructions(); await f.model.selectWorkspace("B");
  pending.resolve(result); await assert.rejects(request, /scopeChanged/);
});

test("automatic discovery respects freshness and scope, joins in flight, and keeps detected agy unavailable", async () => {
  const f = fixture(true), old = new Date(Date.now() - 90_000).toISOString();
  let completedAt = new Date().toISOString(), running = false, detected = false;
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), syntheticOnly: false, executionMode: "workspace",
    runtimes: { detection: { completedAt, running, incomplete: [] }, options: [
      { runtimeId: "agy", registered: false, state: detected ? "detected" : "not_installed", use: "unavailable", unavailableReason: detected ? "adapter_pending" : "not_installed" },
      { runtimeId: "cursor", registered: false, state: detected ? "detected" : "not_installed", use: detected ? "confirm_first_use" : "unavailable" },
    ] },
    runtimeOptions: [{ id: "agy", available: false, selectable: false }, { id: "cursor", available: false, selectable: detected }, { id: "pi", available: true }],
  });
  await f.ready(); await f.model.refresh();
  const retry = () => f.model.retryRuntimeDiscovery("A", "generation-1");
  assert.equal(retry(), undefined, "fresh negatives are not retried");
  completedAt = old; running = true; await f.model.refresh();
  assert.equal(retry(), undefined, "Core already checking");
  running = false; await f.model.refresh();
  assert.equal(f.model.retryRuntimeDiscovery("A", "retired"), undefined);
  const callsBefore = f.calls.length;
  const pending = defer(); f.handlers["workspace.runtime.detect"] = () => pending.promise;
  const scan = retry();
  assert.ok(scan); assert.equal(retry(), scan, "same in-flight request");
  detected = true; pending.resolve(); await scan;
  assert.equal(f.model.getSnapshot().workspace.runtimeOptions[0].selectable, false);
  assert.equal(f.model.getSnapshot().workspace.runtimes.options[0].unavailableReason, "adapter_pending");
  assert.equal(f.model.getSnapshot().workspace.runtimeOptions[1].selectable, true);
  detected = false; await f.model.refresh();
  assert.equal(retry(), undefined, "the same cached negative cannot loop");
  const calls = f.calls.slice(callsBefore);
  assert.deepEqual(calls.find(row => row.method === "workspace.runtime.detect")?.params,
    { workspaceId: "A", expectedGeneration: "generation-1" });
  assert.equal(calls.filter(row => row.method === "workspace.runtime.detect").length, 1);
  assert.ok(calls.every(row => ["workspace.runtime.detect", "workspace.snapshot"].includes(row.method)));
});

test("automatic discovery failure neither blocks a working binding nor retries before cooldown", async () => {
  const f = fixture(true);
  await f.ready();
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), syntheticOnly: false, executionMode: "workspace",
    runtimes: { detection: { completedAt: new Date(Date.now() - 90_000).toISOString(), running: false, incomplete: [] },
      options: [{ runtimeId: "cursor", registered: false, state: "not_installed" }] } });
  await f.model.refresh();
  f.handlers["workspace.runtime.detect"] = () => { throw new Error("synthetic timeout"); };
  await assert.rejects(f.model.retryRuntimeDiscovery("A", "generation-1"), /synthetic timeout/);
  assert.equal(f.model.getSnapshot().runtimeBlocked, false);
  assert.equal(f.model.retryRuntimeDiscovery("A", "generation-1"), undefined);
});

const chatRecoveryCapability = "workspace.chat-recovery.v1";
const retainedProblem = {
  ...snapshot().conversation, runId: "run-paused", taskId: "task-paused", taskState: "interrupted", state: "blocked",
  history: [{ role: "user", content: "Keep the original conversation" }],
  recoveryQuestion: { id: "retained-question", reason: "tool_problem", canContinue: false },
};

test("fresh-task intent survives waiting for ACK and treats a continue message as a new task", async () => {
  const f = fixture(false, [chatRecoveryCapability]);
  const pending = defer();
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: retainedProblem });
  f.handlers["workspace.session.send"] = () => pending.promise;
  await f.ready(); await f.model.refresh();
  f.model.prepareFreshTask();
  assert.equal(f.model.getSnapshot().freshTask, true);
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, null);
  assert.equal(f.calls.some(row => row.method.startsWith("workspace.session.")), false);
  f.model.setDraft("/continue");
  const send = f.model.send();
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, null);
  assert.deepEqual(f.calls.find(row => row.method === "workspace.session.send")?.params, {
    workspaceId: "A", expectedGeneration: "generation-1", agentId: "main", requestId: "nonce-1",
    source: "ui", message: "/continue", startFresh: true,
  });
  pending.resolve({ runId: "new-run" });
  await send;
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, "run:run-paused");
  assert.equal(f.model.getSnapshot().freshTask, false);
  assert.equal(f.model.getSnapshot().draft, "");
  assert.deepEqual(f.model.getSnapshot().workspace.conversation.history, retainedProblem.history);
});

test("rejected fresh task leaves the draft, recovery card and explicit intent in place", async () => {
  const f = fixture(false, [chatRecoveryCapability]);
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: retainedProblem });
  f.handlers["workspace.session.send"] = () => { throw { code: -32000, message: "Fixture refusal" }; };
  await f.ready(); await f.model.refresh();
  f.model.prepareFreshTask(); f.model.setDraft("New instruction");
  await f.model.send();
  assert.equal(f.model.getSnapshot().dismissedRecoveryIdentity, null);
  assert.equal(f.model.getSnapshot().freshTask, true);
  assert.equal(f.model.getSnapshot().draft, "New instruction");
  f.model.cancelFreshTask();
  assert.equal(f.model.getSnapshot().freshTask, false);
});

test("noncontinuable recovery never silently continues and a deliberate answer uses the retained question ID", async () => {
  const f = fixture(false, [chatRecoveryCapability, "workspace.user-interaction.v1"]);
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: retainedProblem });
  await f.ready(); await f.model.refresh();
  await f.model.send(true);
  assert.ok(!f.calls.some(row => row.method === "workspace.session.resume"));
  await f.model.answer("retained-question", "Use the alternate file");
  assert.equal(f.calls.find(row => row.method === "workspace.session.answer")?.params.questionId, "retained-question");
});

test("an unknown retained result blocks the Continue action and command without losing the draft", async () => {
  const f = fixture(false, [chatRecoveryCapability, "workspace.user-interaction.v1"]);
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), conversation: { ...retainedProblem,
    recoveryQuestion: { ...retainedProblem.recoveryQuestion, canContinue: true,
      failures: [{ action: "exec", cause: "unknown_outcome", outcome: "unknown" }] } } });
  await f.ready();
  await f.model.refresh();
  f.model.setDraft("/continue");
  await f.model.send(true);
  await f.model.send();
  assert.ok(!f.calls.some(row => row.method.startsWith("workspace.session.")));
  assert.equal(f.model.getSnapshot().draft, "/continue");
  await f.model.answer("retained-question", "Verify whether the change took effect.");
  assert.equal(f.calls.find(row => row.method === "workspace.session.answer")?.params.questionId, "retained-question");
});

test("old Core never receives the fresh-task payload flag", async () => {
  const f = fixture();
  await f.ready();
  f.model.prepareFreshTask();
  assert.equal(f.model.getSnapshot().freshTask, false);
  f.model.setDraft("Following the old contract");
  await f.model.send();
  assert.ok(!Object.hasOwn(f.calls.find(row => row.method === "workspace.session.send").params, "startFresh"));
});

test("workspace.changed replaces the scoped runtime snapshot and ignores another Workspace", async () => {
  const f = fixture(true);
  await f.ready();
  const original = f.calls.length;
  f.model.workspaceChanged("B");
  assert.equal(f.calls.length, original);
  f.handlers["workspace.snapshot"] = () => ({ ...snapshot(), syntheticOnly: false, executionMode: "workspace",
    runtimeOptions: [{ id: "cursor", available: false, selectable: true }],
  });
  f.model.workspaceChanged("A");
  await tick();
  assert.equal(f.model.getSnapshot().workspace.runtimeOptions[0].selectable, true);
});

const replacementId = "mc_00000000-0000-4000-8000-000000000008";
const blockedRun = "00000000-0000-4000-8000-000000000009";
function connectionRecoveryFixture(capable = true) {
  const f = fixture(true, capable ? ["workspace.connection-resume.v1"] : []);
  const blocked = () => {
    const workspace = snapshot();
    return { ...workspace, syntheticOnly: false, executionMode: "workspace", connections: { revision: 4, defaultConnectionId: "original", connections: [
      { id: replacementId, status: "active", revision: 2, credentialGeneration: "gen_test", keySaved: true },
    ] }, conversation: { ...workspace.conversation, revision: 8, runId: blockedRun, state: "blocked", taskState: "blocked",
      connectionRecovery: { runId: blockedRun, connectionId: "original" } } };
  };
  f.handlers["workspace.select"] = blocked;
  f.handlers["workspace.snapshot"] = blocked;
  return { ...f, blocked };
}
test("confirmed G5 resumes the same run with the captured target and leaves the default unchanged", async () => {
  const { model, calls, handlers, ready } = connectionRecoveryFixture();
  await ready();
  const workspace = model.getSnapshot().workspace;
  handlers["workspace.session.resumeWithConnection"] = async () => ({ runId: blockedRun, duplicate: false });
  await model.resumeWithConnection(workspace, connectionProbeScope(workspace, replacementId));
  assert.deepEqual(calls.filter(row => row.method.startsWith("workspace.session.")), [{
    method: "workspace.session.resumeWithConnection", params: { workspaceId: "A", expectedGeneration: "generation-1", agentId: "main",
      runId: blockedRun, expectedConversationRevision: 8, requestId: "nonce-1", connectionId: replacementId,
      expectedRevision: 4, expectedConnectionRevision: 2, expectedCredentialGeneration: "gen_test", approved: true },
  }]);
  assert.equal(model.getSnapshot().workspace.connections.defaultConnectionId, "original");
});

test("old capability, changed conversation and changed key all stop G5 before dispatch", async () => {
  for (const gate of ["old", "conversation", "key"]) {
    const { model, calls, blocked, handlers, ready } = connectionRecoveryFixture(gate !== "old");
    await ready();
    const original = model.getSnapshot().workspace, target = connectionProbeScope(original, replacementId);
    if (gate !== "old") {
      const current = blocked();
      if (gate === "conversation") current.conversation.revision++;
      else current.connections.connections[0].credentialGeneration = "gen_rotated";
      handlers["workspace.snapshot"] = () => current;
      await model.refresh();
    }
    await assert.rejects(model.resumeWithConnection(original, target), { messageKey: "ws.notice.scopeChanged" });
    assert.equal(calls.filter(row => row.method === "workspace.session.resumeWithConnection").length, 0);
  }
});

test("lost G5 ACK is verified with the same nonce; an alien run receipt stays pending", async () => {
  const { model, calls, handlers, ready } = connectionRecoveryFixture();
  await ready();
  const original = model.getSnapshot().workspace, target = connectionProbeScope(original, replacementId);
  handlers["workspace.session.resumeWithConnection"] = async () => { throw new Error("connection interrupted"); };
  let runId = "alien";
  handlers["workspace.session.receipt"] = params => ({ ...params, resourceGeneration: params.expectedGeneration,
    state: "accepted", runId, reason: "connection_switched" });
  await model.resumeWithConnection(original, target);
  assert.equal(model.getSnapshot().pendingUnknown, true);
  await assert.rejects(model.resumeWithConnection(original, target), { messageKey: "ws.notice.scopeChanged" });
  await model.verifyPending();
  assert.equal(model.getSnapshot().pendingUnknown, true);
  runId = blockedRun;
  await model.verifyPending();
  assert.equal(model.getSnapshot().pendingUnknown, false);
  assert.equal(calls.filter(row => row.method === "workspace.session.resumeWithConnection").length, 1);
  assert.deepEqual(calls.filter(row => row.method === "workspace.session.receipt").map(row => row.params.requestId), ["nonce-1", "nonce-1"]);
});

test("only negotiated known native runtimes can send a new task without a Workspace connection", async () => {
  const capability="workspace.native-zero-connection.v1";
  for (const [runtimeId, ack, available, hasConnection, production, expected, error] of [
    ["agy",true,true,false,true,1,null],["claude",true,true,false,true,1,null],["codex",true,true,false,true,1,null],
    ["agy",false,true,false,true,0,"ws.notice.connectionRequired"],
    ["agy",true,false,false,true,0,"ws.runtimeAccess.runBlocked"],
    ["pi",true,true,false,true,0,"ws.notice.connectionRequired"],["hara",true,true,false,true,0,"ws.notice.connectionRequired"],
    ["future-engine",true,true,false,true,0,"ws.notice.connectionRequired"],[["agy"],true,true,false,true,0,"ws.notice.connectionRequired"],
    ["agy",true,true,false,false,0,"ws.notice.syntheticRequired"],
    ["pi",false,true,true,true,1,null],["agy",false,true,true,true,1,null]
  ]) {
    const f=fixture(production,ack?[capability]:[]);
    const view=()=>{const base=snapshot();return {...base,syntheticOnly:!production,executionMode:production?"workspace":"synthetic",
      agents:base.agents.map(a=>a.agentId==="main"?{...a,runtime:{id:runtimeId,label:"Fixture",available}}:a),
      connections:{revision:1,defaultConnectionId:hasConnection?"fixture-connection":null,connections:[]}};};
    f.handlers["workspace.select"]=view;f.handlers["workspace.snapshot"]=view;
    f.handlers["workspace.session.send"]=()=>{throw new WorkspaceRpcWaitError("workspace.session.send");};
    await f.ready();f.model.setDraft("Keep draft");await f.model.send();
    const sends=f.calls.filter(c=>c.method==="workspace.session.send");
    assert.equal(sends.length,expected,JSON.stringify([runtimeId,ack,available,hasConnection,production]));
    if (expected) {
      assert.equal(sends[0].params.workspaceId,"A");assert.equal(sends[0].params.expectedGeneration,"generation-1");
      assert.equal(sends[0].params.agentId,"main");assert.equal(sends[0].params.message,"Keep draft");
      assert.equal(f.model.getSnapshot().pendingUnknown,true);
      await f.model.send();assert.equal(f.calls.filter(c=>c.method==="workspace.session.send").length,1);
    } else {
      assert.equal(f.model.getSnapshot().error,error);
      assert.equal(f.model.getSnapshot().draft,"Keep draft");
    }
  }
});
