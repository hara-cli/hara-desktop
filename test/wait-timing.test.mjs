import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { LocalWaitClock, waitScope, deriveWaitingView, timingSummary, timingVerified, failureActions, runtimeAdmissionAction, currentRuntimeAdmission, currentWaitReport, waitSnapshotPending } from "../src/wait-timing.ts";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { RATE_LIMIT_WAIT_CAPABILITY, readRateLimit } from "../src/workspace-rate-limit.ts";
import { localInteractionClock } from "../src/workspace-interaction-lifecycle.ts";
import { parseRuntimeStageReport } from "../src/runtime-stage-events.ts";
import { makeT } from "../src/i18n.ts";
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const ids={workspaceId:"ws_"+uuid(1),resourceGeneration:uuid(2),agentId:"ag_"+uuid(3),sessionId:uuid(4),runId:uuid(5),attemptId:uuid(6),historyStart:0};
const points={T0:0,T1:0,T2:10,T3:50,T4:100,T5:null,T6:null,T7:null,T8:null,T9:null};
const timing=(p={})=>({schemaVersion:1,...ids,origin:"host_receive",clientClockErrorMs:1,points:{...points,...p}});
const event=(p={})=>({seq:1,kind:"model_roundtrip",phase:"start",offsetMs:0,durationMs:null,call:1,toolName:null,outcome:null,source:"host",errorKind:null,...p});
const report=(p={})=>({schemaVersion:1,...ids,runtime:{id:"codex",version:null,loginSource:"unknown",model:null,effort:"low",effortSource:"auto"},state:"running",durationMs:null,errorKind:null,events:[event()],droppedEvents:0,...p});
const c=(p={})=>({revision:1,state:"running",sessionId:ids.sessionId,taskId:uuid(7),runId:ids.runId,taskState:"running",objective:"",history:[{role:"user",content:"fixture"}],pastTaskCount:0,usage:{modelCalls:0,inputTokens:0,outputTokens:0},completion:null,...p});
const local=(p={})=>({requestId:uuid(9),startedAtMs:1000,lastEventAtMs:1000,runId:ids.runId,attemptId:ids.attemptId,accepted:true,unknown:false,dispatchElapsedMs:100,repliedElapsedMs:null,completedElapsedMs:null,...p});
const derive=(now,p={})=>deriveWaitingView({conversation:c(),report:report(),timing:timing(),local:local(),now,...p});
const tick=()=>new Promise(r=>setImmediate(r));
test("0.4s status and 2s digits use only the monotonic local send clock",()=>{
 assert.equal(derive(1399).visible,false);assert.equal(derive(1400).visible,true);assert.equal(derive(2999).showSeconds,false);assert.equal(derive(3000).showSeconds,true);assert.equal(derive(1400).phase,"thinking");
 assert.equal(derive(9000,{local:null}).elapsedMs,null);assert.equal(derive(9000,{local:local({runId:null}),sending:true}).phase,"preparing");
});
test("phase priority distinguishes native startup, recovery, one tool, asks, queue and T8 finalization",()=>{
 const spawn=report({events:[event({kind:"spawn",call:null})]});assert.equal(derive(2000,{report:spawn,timing:timing({T4:null})}).phase,"spawn");
 assert.equal(derive(2000,{report:report({events:[event({kind:"cold_start",call:null})]}),timing:timing({T4:null})}).phase,"recovering");
 const tool=report({events:[event({kind:"tool_call",toolName:"workspace_read",targetLabel:"index.ts"})]});assert.equal(derive(2000,{report:tool}).phase,"tool");
 assert.equal(derive(2000,{approvalCount:1}).phase,"approval");assert.equal(derive(2000,{conversation:c({pendingQuestion:{id:"question"}})}).phase,"question");
 assert.equal(derive(2000,{report:report({events:[event({kind:"queued",call:null})]})}).phase,"queued");
 const v=derive(9000,{preview:true,timing:timing({T5:500,T8:6000}),local:local({repliedElapsedMs:6000})});assert.equal(v.phase,"finalizing");assert.equal(v.elapsedMs,6000);
 assert.equal(derive(2000,{pendingUnknown:true,local:local({runId:null})}).phase,"unknown");
});
test("1.5s startup, 8s long history, 20s event silence and 60s no first token thresholds",()=>{
 const spawn=report({events:[event({kind:"spawn",call:null,offsetMs:0})]});
 assert.equal(derive(2511,{report:spawn,timing:timing({T4:null})}).hint,"spawn_slow");
 assert.equal(derive(9099,{report:report({contextTokens:20000})}).hint,null);assert.equal(derive(9100,{report:report({contextTokens:20000})}).hint,"long_history");
 assert.equal(derive(21000).hint,"silent");assert.equal(derive(61100).hint,"no_first");assert.equal(derive(61100,{preview:true,local:local({lastEventAtMs:61099})}).hint,null);
 assert.equal(derive(9100,{conversation:c({state:"awaiting_user",pendingQuestion:{id:"q"}}),report:report({contextTokens:20000})}).hint,null);
});
test("local clock clamps regressions, isolates scopes and freezes only matched T8/T9",()=>{
 let now=1000;const clock=new LocalWaitClock(()=>now),scope="A";clock.begin(scope,uuid(9),[uuid(10)]);clock.accept(scope,uuid(9),ids.runId);
 now=2000;clock.observe(scope,c(),[report()], [timing()]);const first=clock.get(scope);now=2500;clock.observe(scope,c(),[report()],[timing()]);assert.equal(clock.get(scope).lastEventAtMs,first.lastEventAtMs);
 now=9000;clock.observe(scope,c(),[report()],[timing({T8:6000})]);assert.equal(clock.get(scope).repliedElapsedMs,6000);assert.equal(clock.get(scope).completedElapsedMs,null);
 clock.observe(scope,c(),[report()],[timing({T8:6000,T9:8000})]);assert.equal(clock.get(scope).completedElapsedMs,8000);
 now=500;assert.equal(clock.now(),9000);clock.begin("B",uuid(11),[]);assert.equal(clock.get("B").startedAtMs,9000);assert.equal(clock.get("missing"),null);
 assert.notEqual(waitScope({workspaceId:ids.workspaceId,resourceGeneration:ids.resourceGeneration,selectedAgentId:ids.agentId,conversation:c()}),waitScope({workspaceId:ids.workspaceId,resourceGeneration:ids.resourceGeneration,selectedAgentId:ids.agentId,conversation:c({sessionId:uuid(99)})}));
});
test("T9 plus matching Core verification is required; missing segments stay unknown",()=>{
 const done=report({state:"completed",durationMs:8000}),conversation=c({state:"completed",taskState:"completed",completion:{state:"verified"}});
 assert.equal(timingVerified(done,timing({T8:6000}),conversation),false);assert.equal(timingVerified(done,timing({T8:6000,T9:8000}),conversation),true);
 assert.equal(timingVerified(done,timing({T9:8000}),{...conversation,runId:uuid(99)}),false);
 const s=timingSummary(done,timing({T5:1000,T8:6000,T9:8000}));assert.equal(s.totalMs,8000);assert.equal(s.startupMs,null);assert.equal(s.toolMs,null);assert.equal(s.finalizeMs,2000);
 assert.equal(currentWaitReport(c(),[done],local({runId:null})),undefined);
});
test("closed action mapping never offers unknown-outcome replay",()=>{
 assert.deepEqual(failureActions("runtime_auth_required"),["login"]);assert.deepEqual(failureActions("runtime_auth_rejected"),["login"]);
 assert.deepEqual(failureActions("runtime_network",{canRetry:true}),["proxy-settings","retry"]);assert.deepEqual(failureActions("runtime_proxy"),["proxy-settings"]);
 for(const kind of ["runtime_rate_limit","runtime_quota","invalid_model"])assert.deepEqual(failureActions(kind,{canRetry:true}),["retry","model-settings"]);
 assert.deepEqual(failureActions("timeout",{canRetry:true}),["retry"]);assert.deepEqual(failureActions("not_installed"),["runtime-settings"]);
 assert.deepEqual(failureActions("timeout",{canRetry:true,unknown:true}),["verify","runtime-settings"]);assert.deepEqual(failureActions(null,{contextFull:true,canNewSession:true}),["new-session"]);
});
test("Desk parser accepts optional closed additions but rejects paths, secrets and arbitrary provenance",()=>{
 const value=report({contextTokens:123,events:[event({kind:"tool_call",toolName:"workspace_read",targetLabel:"index.ts"}),event({seq:2,kind:"retry",phase:"mark",call:null,errorKind:"timeout"})]});assert.ok(parseRuntimeStageReport(value));
 for(const targetLabel of ["../private.txt",".env","token=hidden","x".repeat(41)])assert.equal(parseRuntimeStageReport({...value,events:[{...value.events[0],targetLabel}]}),null);
 assert.equal(parseRuntimeStageReport({...value,runtime:{...value.runtime,effortSource:"guessed"}}),null);
});
function modelFixture({ rateLimit = false } = {}){
 let snapshot={workspaceId:ids.workspaceId,resourceGeneration:ids.resourceGeneration,selectedAgentId:ids.agentId,label:"Fixture",syntheticOnly:true,agents:[{agentId:ids.agentId,kind:"main",state:"active",identity:{displayName:"Hara"},runtime:{id:"pi",label:"Pi",available:true}}],connections:{revision:1,defaultConnectionId:"fixture",connections:[]},approvals:[],conversation:c({state:"idle",runId:null,history:[]})};
 const calls=[];let snapshotGate=null;let sendError=null;
 const rpc={supportsCapability:name=>name!==RATE_LIMIT_WAIT_CAPABILITY || rateLimit,async request(method,params){calls.push({method,params});if(method==="workspace.list")return{revision:1,syntheticOnly:true,activeWorkspaceId:ids.workspaceId,workspaces:[{workspaceId:ids.workspaceId,label:"Fixture",active:true,role:"OWNER"}]};
 if(method==="workspace.session.send"){if(sendError)throw sendError;snapshot={...snapshot,conversation:c({runtimeStages:[report()],messageTimings:[timing()]})};return{runId:ids.runId};}
 if(method==="workspace.session.pause-rate-limit")throw Object.assign(new Error("Wait already ended"),{code:-32000});
 if(method==="workspace.session.new"){
  snapshot={...snapshot,conversation:{...snapshot.conversation,revision:snapshot.conversation.revision+1,nativeSessionFailure:undefined,
    nativeSession:{...snapshot.conversation.nativeSession,revision:4,status:"empty",lastResetRequestId:params.requestId}}};
  return {requestId:params.requestId,revision:4};
 }
 if(method==="workspace.snapshot"&&snapshotGate)return snapshotGate();return structuredClone(snapshot);}};
 const model=new WorkspaceDevModel(rpc,()=>uuid(9));return{model,calls,set:value=>{snapshot=value;},get:()=>snapshot,gate:value=>{snapshotGate=value;},failSend:error=>{sendError=error;},ready:()=>model.selectWorkspace(ids.workspaceId)};
}
test("local send observes an accepted scope without creating clock-driven RPC or replay",async()=>{
 const f=modelFixture();await f.ready();f.model.setDraft("fixture");await f.model.send();const before=f.calls.length;
 assert.equal(f.model.getWaitTimingSnapshot().runId,ids.runId);assert.equal(f.model.getOptimisticMessage(),null);
 for(let n=0;n<100;n++)deriveWaitingView({conversation:f.get().conversation,local:f.model.getWaitTimingSnapshot(),report:report(),now:performance.now()+1000*n});
 assert.equal(f.calls.length,before);assert.equal(f.calls.filter(x=>x.method==="workspace.session.send").length,1);
});
test("a push arriving during refresh schedules another snapshot and retains final T9",async()=>{
 const f=modelFixture();await f.ready();let resolve;const pending=new Promise(r=>resolve=r);const stale=structuredClone(f.get());let reads=0;
 f.gate(()=>++reads===1?pending:Promise.resolve(structuredClone(f.get())));const refresh=f.model.refresh();await tick();
 f.model.workspaceChanged(ids.workspaceId,ids.agentId);const final={...f.get(),conversation:c({state:"completed",taskState:"completed",completion:{state:"verified"},runtimeStages:[report({state:"completed",durationMs:8000})],messageTimings:[timing({T8:6000,T9:8000})]})};f.set(final);resolve(stale);await refresh;await tick();await tick();
 assert.equal(reads,2);assert.equal(f.model.getSnapshot().workspace.conversation.messageTimings[0].points.T9,8000);
});
const require=createRequire(import.meta.url),root=fileURLToPath(new URL("../",import.meta.url));
const bundle=await build({stdin:{contents:'export { Transcript } from "./src/WorkspaceLocalDev.tsx";export { WorkspaceWaiting, compactFailureHandled, friendlyTool } from "./src/WorkspaceWaitTiming.tsx"; export { currentProviderFailure, waitFailureKind } from "./src/wait-timing.ts";',resolveDir:root,loader:"tsx"},bundle:true,format:"cjs",platform:"node",jsx:"automatic",external:["react"],loader:{".css":"empty",".svg":"dataurl"},write:false});
const module={exports:{}};new Function("require","module","exports",bundle.outputFiles[0].text)(require,module,module.exports);
const React=require("react"),{renderToStaticMarkup}=require("react-dom/server");
test("normal chat shows one menu entry and keeps technical details out of the timeline",()=>{
 for(const locale of ["en","zh-Hans","zh-Hant"]){
   const t=makeT(locale), history=[{role:"user",content:"question"},{role:"assistant",text:"answer",tools:[]}];
   const render=(stage)=>renderToStaticMarkup(React.createElement(module.exports.Transcript,{history,stages:[stage],t,onViewLog(){}}));
   const html=render(report({state:"completed",durationMs:32000}));
   assert.doesNotMatch(html,/wsd-timing-chip|hd-slow-dot|wsd-runtime-stages|32s/);
   assert.ok(html.includes(t("ws.trace.log")));
   const failed=render(report({state:"error",durationMs:8000,errorKind:"runtime_network"}));
   assert.match(failed,/data-trace-result="error"/);
   assert.doesNotMatch(failed,/wsd-runtime-stages|open=""/);
   assert.equal(module.exports.friendlyTool("private-tool-name",t),t("ws.wait.tool.generic"));
 }
});
test("compaction stays at its absolute boundary",()=>{
 const t=makeT("en"),value={id:uuid(12),agentId:ids.agentId,sessionId:ids.sessionId,runId:ids.runId,at:new Date(0).toISOString(),runtimeId:"codex",method:"codex-native",status:"completed",historyStart:2,beforeTokens:null,afterTokens:null,summary:{goals:[],decisions:[],unfinished:[],references:[],cards:[],recent:[]},usage:{requests:1,inputTokens:null,outputTokens:null,cachedInputTokens:null}};
 const html=renderToStaticMarkup(React.createElement(module.exports.Transcript,{history:[{role:"user",content:"one"},{role:"assistant",text:"two",tools:[]},{role:"user",content:"three"}],compactions:[value],stages:[report({state:"completed",durationMs:8000})],t,onViewLog(){}}));
 assert.ok(html.indexOf("two")<html.indexOf("wsd-context-compaction"));assert.ok(html.indexOf("wsd-context-compaction")<html.indexOf("three"));assert.doesNotMatch(html,/wsd-runtime-stages/);
});
test("normal chat has no busy interval, and its log entry uses the accessible message menu",()=>{
 const source=readFileSync(new URL("../src/WorkspaceLocalDev.tsx",import.meta.url),"utf8"),menu=readFileSync(new URL("../src/MessageActions.tsx",import.meta.url),"utf8"),css=readFileSync(new URL("../src/wait-timing.css",import.meta.url),"utf8");
 assert.equal(source.includes('setInterval(() => { void model.refresh(); }, 1000)'),false);assert.ok(menu.includes('event.key === "Escape"'));assert.ok(menu.includes('log.open()'));assert.ok(css.includes('prefers-reduced-motion'));assert.ok(css.includes('[data-motion="off"]'));
});

test("a dropped terminal push is recovered after three stale seconds without replay",async t=>{
 const f=modelFixture();await f.ready();f.model.setDraft("fixture");await f.model.send();
 t.mock.timers.enable({apis:["setTimeout"]});const stop=f.model.watchStaleConversation();
 try{const before=f.calls.filter(x=>x.method==="workspace.snapshot").length;
 f.set({...f.get(),conversation:c({state:"completed",taskState:"completed",completion:{state:"verified"},runtimeStages:[report({state:"completed",durationMs:8000})],messageTimings:[timing({T8:6000,T9:8000})]})});
 t.mock.timers.tick(2999);await tick();assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before);
 t.mock.timers.tick(1);await tick();assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+1);
 assert.equal(f.model.getSnapshot().workspace.conversation.messageTimings[0].points.T9,8000);
 t.mock.timers.tick(20000);await tick();assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+1);
 assert.equal(f.calls.filter(x=>/workspace.session.(send|resume)$/.test(x.method)).length,1);
 }finally{stop();}
});
test("active pushes rearm fallback, local drafts do not, and disconnect cleanup cancels it",async t=>{
 const f=modelFixture();await f.ready();f.model.setDraft("fixture");await f.model.send();
 t.mock.timers.enable({apis:["setTimeout"]});const stop=f.model.watchStaleConversation();
 try{const before=f.calls.filter(x=>x.method==="workspace.snapshot").length;
 for(let i=0;i<5;i++){t.mock.timers.tick(2000);f.model.workspaceChanged(ids.workspaceId,ids.agentId);await tick();}
 assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+5,"healthy pushes add no fallback polling");
 t.mock.timers.tick(2000);f.model.setDraft("keep typing");t.mock.timers.tick(1000);await tick();
 assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+6,"local typing cannot hide a missing terminal push");
 stop();t.mock.timers.tick(10000);await tick();assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+6);
 }finally{stop();}
});
test("stale fallback does not duplicate an in-flight read or schedule after teardown",async t=>{
 const f=modelFixture();await f.ready();f.model.setDraft("fixture");await f.model.send();let resolve;
 f.gate(()=>new Promise(r=>{resolve=r;}));t.mock.timers.enable({apis:["setTimeout"]});const stop=f.model.watchStaleConversation();
 const before=f.calls.filter(x=>x.method==="workspace.snapshot").length;
 try{t.mock.timers.tick(3000);await tick();assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+1);
 t.mock.timers.tick(9000);await tick();assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+1);
 stop();resolve(structuredClone(f.get()));await tick();t.mock.timers.tick(10000);await tick();
 assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+1);
 }finally{stop();if(resolve)resolve(structuredClone(f.get()));}
});

test("the conversation status keeps one current-run Stop before output and during a preview",async()=>{
 const f=modelFixture();await f.ready();f.model.setDraft("fixture");await f.model.send();
 const markup=t=>renderToStaticMarkup(React.createElement(module.exports.WorkspaceWaiting,{model:f.model,t,name:"Colleague",runtime:"Pi",disabled:false,onSettings(){}}));
 for(const locale of ["en","zh-Hans","zh-Hant"]){
  const t=makeT(locale),html=markup(t);
  assert.equal((html.match(/wsd-wait-stop/g)||[]).length,1);
  assert.ok(html.includes(t("ws.wait.action.stop")));
  assert.doesNotMatch(html, /wsd-wait-stop"[^>]*disabled=""/);
 }
 f.model.assistantPreview({schemaVersion:1,...ids,requestId:uuid(9),nativeTurnId:"native-fixture",itemId:"item-fixture",seq:1,text:"Working",draft:true,evidenceVerified:false});
 assert.match(markup(makeT("en")),/wsd-wait-stop/);
 f.set({...f.get(),conversation:c({state:"draining"})});await f.model.refresh();
 assert.match(markup(makeT("en")),/wsd-wait-stop"[^>]*disabled=""/);
});

test("active validated preview pushes also defer stale snapshot fallback",async t=>{
 const f=modelFixture();await f.ready();f.model.setDraft("fixture");await f.model.send();
 t.mock.timers.enable({apis:["setTimeout"]});const stop=f.model.watchStaleConversation();
 try{const before=f.calls.filter(x=>x.method==="workspace.snapshot").length;
 for(let i=0;i<5;i++){t.mock.timers.tick(2000);f.model.assistantPreview({schemaVersion:1,...ids,requestId:uuid(9),nativeTurnId:"native-fixture",itemId:"item-fixture",seq:i+1,text:"x".repeat(i+1),draft:true,evidenceVerified:false});await tick();}
 assert.ok(f.model.getAssistantPreviewSnapshot());assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before);
 t.mock.timers.tick(3000);await tick();assert.equal(f.calls.filter(x=>x.method==="workspace.snapshot").length,before+1);
 }finally{stop();}
});


test("authentication failures check account access without requiring a new local login",()=>{
 let settings=0;
 for(const locale of ["en","zh-Hans","zh-Hant"])for(const kind of ["runtime_auth_required","runtime_auth_rejected"])for(const loginSource of ["host","isolated","unknown"]){
  const failed=report({state:"error",durationMs:8000,errorKind:kind,runtime:{...report().runtime,loginSource}});
  const conversation=c({state:"blocked",taskState:"blocked",resumeAdmission:{allowed:false,reason:"runtime_unavailable"}});
  const model={getSnapshot:()=>({workspace:{conversation,approvals:[]},loading:false,sending:false,pendingUnknown:false,runtimeBlocked:false}),
   subscribeWaitTiming:()=>()=>{},getWaitTimingSnapshot:()=>null,subscribeAssistantPreview:()=>()=>{},getAssistantPreviewSnapshot:()=>null,
   runtimeStageReports:()=>[failed],supportsNativeSessions:()=>false,waitClock:{now:()=>0}};
  const t=makeT(locale),html=renderToStaticMarkup(React.createElement(module.exports.WorkspaceWaiting,{model,t,name:"Hara",runtime:"Codex",disabled:false,onSettings(){settings++;}}));
  assert.ok(html.includes(t("ws.wait.action.login")));assert.ok(html.includes(t(`ws.wait.failure.${kind}`)));
  assert.doesNotMatch(html,/sign in again|needs you to sign in|needs to be renewed|重新登[录入]|需要登[录入]/i);
 }
 assert.equal(settings,0,"rendering never starts login, opens settings, or replays the task");
});

test("brief hidden tool metadata keeps a continuous sender while visible cards separate it",()=>{
 const history=[{role:"assistant",text:"First visible reply",tools:["workspace_read"]},{role:"tool",results:[{id:"call",name:"workspace_read",content:"Synthetic read",isError:false}]},{role:"assistant",text:"Second visible reply",tools:[]}];
 const render=detailed=>renderToStaticMarkup(React.createElement(module.exports.Transcript,{history,t:makeT("en"),detailed,showAuthor:true}));
 assert.equal((render(false).match(/class="hs-who"/g)??[]).length,1);assert.equal((render(true).match(/class="hs-who"/g)??[]).length,2);
});

test("provider reasons are closed, capability-gated and never replace a pending request",()=>{
 const projected={kind:"subscription",httpStatus:400,retryable:false};
 const conversation=c({state:"error",providerOutcome:{...projected,message:"fixture-secret"}});
 const outcome=module.exports.currentProviderFailure;
 assert.deepEqual(outcome(conversation,true,false),projected);
 assert.equal(outcome(conversation,false,false),null);
 assert.equal(outcome(conversation,true,true),null);
 assert.equal(outcome({...conversation,state:"running"},true,false),null);
 assert.equal(outcome({...conversation,providerOutcome:{...projected,httpStatus:"400"}},true,false),null);
 assert.equal(outcome({...conversation,providerOutcome:{...projected,retryAfterMs:100}},true,false),null);
 assert.deepEqual(outcome({...conversation,providerRequestRejection:{kind:"subscription_or_billing",httpStatus:400}},false,false),
  {kind:"subscription_or_billing",httpStatus:400,retryable:false});
});

test("a generic failure narrows only to the last failed model round-trip",()=>{
 const failed={kind:"model_roundtrip",phase:"end",outcome:"error",errorKind:"runtime_network"};
 const successful={kind:"model_roundtrip",phase:"end",outcome:"completed",errorKind:null};
 assert.equal(module.exports.waitFailureKind(report({errorKind:"runtime_failed",events:[failed]})),"runtime_network");
 assert.equal(module.exports.waitFailureKind(report({errorKind:"runtime_failed",events:[failed,successful]})),"runtime_failed");
 assert.equal(module.exports.waitFailureKind(report({errorKind:"timeout",events:[failed]})),"timeout");
});

test("send ACKs hide the pre-send failure until its run or revision changes", () => {
 const clock = new LocalWaitClock(() => 1000), scope = "A", request = uuid(9);
 const before = c({state: "blocked", revision: 4});
 const baseline = {runId: before.runId, revision: before.revision};
 for (const runId of [before.runId, uuid(44)]) {
  clock.begin(scope, request, [ids.attemptId], baseline);
  clock.accept(scope, request, runId);
  clock.observe(scope, before, [report({state: "error", errorKind: "runtime_failed"})], []);
  assert.equal(waitSnapshotPending(before, clock.get(scope), false, false), true);
  const next = c({runId, revision: 5});
  clock.observe(scope, next, [], []);
  assert.equal(waitSnapshotPending(next, clock.get(scope), false, false), false);
  clock.refuse(scope, request);
 }
});

test("current scheduled runs remain cancellable and show their own failure with old local timing", async t => {
 const readStore = t.mock.method(React, "useSyncExternalStore", (_subscribe, getSnapshot) => getSnapshot());
 const f = modelFixture();
 await f.ready();
 f.model.setDraft("fixture");
 await f.model.send();
 const render = () => renderToStaticMarkup(React.createElement(module.exports.WorkspaceWaiting, {
  model: f.model, t: makeT("en"), name: "Colleague", runtime: "Pi", disabled: false, onSettings() {},
 }));
 const scheduled = uuid(55);
 const current = c({runId: scheduled, revision: 5, runtimeStages: []});
 f.set({...f.get(), conversation: current});
 await f.model.refresh();
 const previous = f.model.getWaitTimingSnapshot();
 assert.equal(previous.runId, ids.runId);
 assert.equal(previous.completedElapsedMs, null, "cover clocks which never saw T9");
 const html = render();
 assert.ok(readStore.mock.calls.length > 0, "read real client-side hook snapshots");
 assert.equal((html.match(/wsd-wait-stop/g) ?? []).length, 1);
 assert.doesNotMatch(html, /wsd-wait-stop"[^>]*disabled=""/);
 assert.doesNotMatch(html, /wsd-wait-elapsed/);
 await f.model.cancel();
 assert.deepEqual(f.calls.filter(call => call.method === "workspace.session.cancel").map(call => call.params.runId), [scheduled]);

 const failure = c({runId: scheduled, state: "blocked", revision: 6,
  providerOutcome: {kind: "billing", httpStatus: 402, retryable: false}});
 f.set({...f.get(), conversation: failure});
 await f.model.refresh();
 assert.match(render(), /data-wait-failure="billing"/);
 assert.match(render(), new RegExp(makeT("en")("ws.wait.action.change-connection")));

 f.set({...f.get(), conversation: {...failure, runId: ids.runId, revision: 7}});
 await f.model.refresh();
 assert.equal(f.model.getWaitTimingSnapshot().attemptId, ids.attemptId);
 assert.match(render(), /data-wait-failure="billing"/, "stage reports are optional even for a known attempt");
});

test("an unknown send leaves one Stop for a confirmed scheduled run and a separate receipt check", async t => {
 t.mock.method(React, "useSyncExternalStore", (_subscribe, getSnapshot) => getSnapshot());
 const f = modelFixture();
 const labels = makeT("en");
 const render = () => renderToStaticMarkup(React.createElement(module.exports.WorkspaceWaiting, {
  model: f.model, t: labels, name: "Colleague", runtime: "Pi", disabled: false, onSettings() {},
 }));
 await f.ready();
 f.model.setDraft("fixture");
 f.failSend(new Error("Fixture acknowledgement lost"));
 await f.model.send();
 assert.equal(f.model.getSnapshot().pendingUnknown, true);
 assert.doesNotMatch(render(), /wsd-wait-stop/);

 const scheduled = uuid(87);
 f.set({...f.get(), conversation: c({runId: scheduled, revision: 5, runtimeStages: []})});
 await f.model.refresh();
 assert.equal(f.model.getSnapshot().pendingUnknown, true);
 const html = render();
 assert.match(html, /data-wait-phase="unknown"/);
 assert.ok(html.includes(labels("ws.wait.action.verify")));
 assert.equal((html.match(/wsd-wait-stop/g) ?? []).length, 1);
 assert.doesNotMatch(html, /wsd-wait-stop"[^>]*disabled=""/);
 await f.model.cancel();
 assert.deepEqual(f.calls.filter(call => call.method === "workspace.session.cancel").map(call => call.params), [{
  workspaceId: ids.workspaceId, expectedGeneration: ids.resourceGeneration, agentId: ids.agentId, runId: scheduled,
 }]);
 assert.equal(f.calls.filter(call => call.method === "workspace.session.send").length, 1);
 assert.equal(f.model.getSnapshot().pendingUnknown, true);
});

test("typed Codex origin refusal replaces the generic failure and resets only the current run", async t => {
 t.mock.method(React, "useSyncExternalStore", (_subscribe, getSnapshot) => getSnapshot());
 const f = modelFixture();
 await f.ready();
 const terminal = report({state:"error", durationMs:148,errorKind:"runtime_failed",
  events:[event({kind:"queued",phase:"start",call:null}),
    event({seq:2,kind:"complete",phase:"mark",offsetMs:148,durationMs:148,call:null,outcome:"error",errorKind:"runtime_failed"})]});
 const failure = {kind:"runtime_session_origin_mismatch",runId:ids.runId,attemptId:ids.attemptId,action:"new_native_session"};
 f.set({...f.get(), agents:f.get().agents.map(agent=>({...agent,runtime:{...agent.runtime,id:"codex"}})),
  conversation:c({state:"blocked",revision:7,runtimeStages:[terminal],nativeSessionFailure:failure,
   blockReason:"Synthetic localized Codex source mismatch",
   nativeSession:{runtimeId:"codex",revision:3,status:"ready",lastResetRequestId:null}})});
 await f.model.refresh();
 assert.equal(f.model.runtimeStageReports().length,1);
 const current = f.model.getSnapshot().workspace;
 const html = renderToStaticMarkup(React.createElement(module.exports.WorkspaceWaiting, {
  model:f.model,t:makeT("en"),name:"Colleague",runtime:"Codex",disabled:false,onSettings() {},
 }));
 assert.doesNotMatch(html,/data-wait-failure|wsd-wait-stop/);

 await f.model.newNativeSession({snapshot:current,attemptId:uuid(91)});
 await f.model.newNativeSession({snapshot:{...current,selectedAgentId:"other"},attemptId:ids.attemptId});
 await f.model.newNativeSession({snapshot:{...current,conversation:{...current.conversation,revision:6}},attemptId:ids.attemptId});
 assert.ok(!f.calls.some(call=>call.method==="workspace.session.new"));

 f.model.setDraft("Send this manually after reset");
 await f.model.newNativeSession({snapshot:current,attemptId:ids.attemptId});
 const writes = f.calls.filter(call=>call.method==="workspace.session.new");
 assert.equal(writes.length,1);
 assert.deepEqual(writes[0].params,{workspaceId:ids.workspaceId,expectedGeneration:ids.resourceGeneration,agentId:ids.agentId,
  expectedRevision:7,expectedNativeRevision:3,requestId:uuid(9),approved:true});
 assert.equal(f.model.getSnapshot().draft,"Send this manually after reset");
 assert.equal(f.model.getSnapshot().syncNotice,"ws.native.newReady");
 assert.equal(f.model.getSnapshot().workspace.conversation.nativeSessionFailure,undefined);
 assert.ok(!f.calls.some(call=>["workspace.session.send","workspace.session.resume"].includes(call.method)));
});

test("rate limit projects the deadline, the single Pause action, and distinct terminal state text", async () => {
  const f = modelFixture();
  const resetAt = new Date(Date.now() + 300_000).toISOString();
  const sample = { runId: ids.runId, resetAt, waitedOnce: true, state: "waiting" };
  await f.ready();
  f.set({ ...f.get(), conversation: c({ rateLimit: sample }) });
  await f.model.refresh();
  assert.deepEqual(readRateLimit(sample, ids.runId), sample);
  for (const value of [{ ...sample, runId: uuid(99) }, { ...sample, resetAt: null }, { ...sample, waitedOnce: false },
    { ...sample, resetAt: "2026-02-30T07:05:00.000Z" }, { ...sample, state: "retrying" }])
    assert.equal(readRateLimit(value, ids.runId), null);
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), time = localInteractionClock(resetAt, locale);
    const markup = rateLimit => renderToStaticMarkup(React.createElement(module.exports.WorkspaceWaiting, {
      model: f.model, t, locale, name: "Hara", runtime: "Pi", disabled: false, onSettings() {}, rateLimit,
    }));
    const waiting = markup(sample);
    assert.ok(waiting.includes(t("ws.rateLimit.until", { time })));
    assert.ok(waiting.includes(t("ws.rateLimit.pause")));
    assert.equal((waiting.match(/<button/g) ?? []).length, 1);
    for (const state of ["paused", "interrupted", "missed"]) {
      const html = markup({ ...sample, state });
      assert.ok(html.includes(t(`ws.rateLimit.${state}`, { time })));
      assert.ok(!html.includes(t("ws.rateLimit.until", { time })));
    }
  }
});

test("pause-rate-limit is bound to the attached run and refreshes on a stale refusal without replay", async () => {
  const f = modelFixture({ rateLimit: true });
  const rateLimit = { runId: ids.runId, resetAt: new Date(Date.now() + 300_000).toISOString(), waitedOnce: true, state: "waiting" };
  f.set({ ...f.get(), conversation: c({ rateLimit }) });
  await f.ready();
  await f.model.pauseRateLimit(uuid(99));
  assert.equal(f.calls.some(row => row.method === "workspace.session.pause-rate-limit"), false);
  const start = f.calls.length;
  await Promise.all([f.model.pauseRateLimit(ids.runId), f.model.pauseRateLimit(ids.runId)]);
  assert.deepEqual(f.calls.slice(start), [
    { method: "workspace.session.pause-rate-limit", params: {
      workspaceId: ids.workspaceId, expectedGeneration: ids.resourceGeneration, agentId: ids.agentId, runId: ids.runId,
    } },
    { method: "workspace.snapshot", params: {
      workspaceId: ids.workspaceId, agentId: ids.agentId,
    } },
  ]);
  f.set({ ...f.get(), conversation: c({ rateLimit: { ...rateLimit, state: "missed" }, state: "blocked" }) });
  await f.model.refresh();
  await f.model.pauseRateLimit(ids.runId);
  assert.equal(f.calls.filter(row => row.method === "workspace.session.pause-rate-limit").length, 1);
  assert.equal(f.calls.some(row => row.method === "workspace.session.resume"), false);
});

test("runtime-stage rate-limit retry accepts only the typed wait metadata", () => {
  const mark = event({ kind: "retry", phase: "mark", call: null, errorKind: "runtime_rate_limit",
    resetAt: "2026-12-02T07:20:00.000Z", waitedOnce: true });
  assert.deepEqual(parseRuntimeStageReport(report({ events: [mark] })).events, [mark]);
  for (const bad of [{ ...mark, raw: "private" }, { ...mark, errorKind: "timeout" },
    { ...mark, resetAt: "today" }, { ...mark, waitedOnce: "true" }, { ...mark, waitedOnce: undefined }])
    assert.equal(parseRuntimeStageReport(report({ events: [bad] })), null);
});

test("native Claude failure uses the current attempt, the existing failure row, and only a verified reset", () => {
  const terminal = report({state: "blocked", durationMs: 500, errorKind: "runtime_failed",
    runtime: { ...report().runtime, id: "claude", loginSource: "host" }});
  const resetAtMs = Date.now() + 60_000;
  const quota = {runtime: "claude", loginSource: "host", runId: ids.runId, attemptId: ids.attemptId,
    kind: "rate_limited", reason: "usage_window_exhausted", httpStatus: 429, retryable: true, resetAtMs};
  const login = {runtime: "claude", loginSource: "host", runId: ids.runId, attemptId: ids.attemptId,
    kind: "auth", reason: "host_login_required", httpStatus: null, retryable: false};
  const marker = "runtime_auth_required";
  let conversation = c({state: "blocked", runtimeProviderOutcome: quota, resumeAdmission: {allowed: true}, blockReason: marker});
  const w = {workspaceId: ids.workspaceId, resourceGeneration: ids.resourceGeneration, selectedAgentId: ids.agentId,
    syntheticOnly: false, executionMode: "workspace", approvals: [], agents: [{agentId: ids.agentId, state: "active", runtime: {id: "claude"}}]};
  let flags = {}, supported = true, admissionSupported = false, reportsForView = [terminal];
  const never = () => { assert.fail("render must not make an RPC"); };
  const model = {
    getSnapshot: () => ({workspace: {...w, conversation}, ...flags}), runtimeStageReports: () => reportsForView,
    supportsClaudeOutcome: () => supported, supportsRuntimeAdmissionReasons: () => admissionSupported,
    supportsProviderOutcome: () => true, supportsNativeSessions: () => true,
    folderAccessScope: () => null, subscribeWaitTiming: () => () => {}, subscribeAssistantPreview: () => () => {},
    subscribeLiveTrace: () => () => {}, getWaitTimingSnapshot: () => null, getAssistantPreviewSnapshot: () => null,
    getLiveTraceSnapshot: () => null, refresh: never, cancel: never, send: never,
  };
  const render = (locale = "en") => renderToStaticMarkup(React.createElement(module.exports.WorkspaceWaiting, {
    model, t: makeT(locale), locale, name: "Fixture", runtime: "Claude", disabled: false, onSettings: never,
  }));
  assert.match(render(), /data-wait-failure="claude".*data-claude-reset-time/s);
  assert.match(render(), /<button[^>]*disabled="">Retry<\/button>/);
  for (const outcome of [
    {...quota, resetAtMs: undefined}, {...quota, resetAtMs: Date.now() - 1}, {...quota, resetAtMs: Date.now() + 8 * 86_400_000},
  ]) {
    conversation = {...conversation, runtimeProviderOutcome: outcome};
    assert.match(render(), /data-wait-failure="claude"/);
    assert.doesNotMatch(render(), /data-claude-reset-time/);
  }
  conversation = {...conversation, runtimeProviderOutcome: login};
  for (const lang of ["en", "zh-Hans", "zh-Hant"]) {
    const html = render(lang);
    assert.match(html, /data-wait-failure="claude".*claude auth login/s);
    assert.doesNotMatch(html, /<button[^>]*>[^<]*claude auth login/);
  }
  for (const outcome of [
    {...quota, attemptId: uuid(99)}, {...quota, runId: uuid(99)}, {...quota, httpStatus: 429.5},
    {...quota, kind: "timeout"}, {...quota, reason: "raw_failure"}, {...quota, resetAtMs: "later"}, {...quota, raw: "PRIVATE_SENTINEL"},
    {...login, resetAtMs}, {...login, loginSource: "isolated"},
  ]) {
    conversation = {...conversation, runtimeProviderOutcome: outcome};
    assert.doesNotMatch(render(), /data-wait-failure="claude"|data-claude-reset-time|PRIVATE_SENTINEL/);
  }
  conversation = {...conversation, runtimeProviderOutcome: quota};
  for (const mismatch of [{agentId: uuid(99)}, {workspaceId: "ws_" + uuid(99)}, {resourceGeneration: uuid(99)}, {sessionId: uuid(99)}, {state: "running"}]) {
    reportsForView = [{...terminal, ...mismatch}];
    assert.doesNotMatch(render(), /data-wait-failure="claude"|data-claude-reset-time/);
  }
  reportsForView = [terminal, {...terminal, attemptId: uuid(91), historyStart: 1}];
  assert.doesNotMatch(render(), /data-wait-failure="claude"|data-claude-reset-time/, "same run with a newer attempt");
  reportsForView = [terminal];
  for (const flag of ["freshTask", "sending", "pendingUnknown", "runtimeChanging", "loading"]) {
    flags = {[flag]: true};
    assert.doesNotMatch(render(), /data-wait-failure="claude"|data-claude-reset-time/);
  }
  flags = {};
  supported = false;
  assert.equal(module.exports.compactFailureHandled(conversation, terminal), false, "the existing marker owns legacy recovery");
  conversation = {...conversation, providerOutcome: {kind: "billing", httpStatus: 402, retryable: false}};
  assert.match(render(), /data-wait-failure="billing"/);
  assert.doesNotMatch(render(), /data-claude-reset-time/);

  // The reserved project-instructions reason uses the same compact row once Core sends it.
  admissionSupported = true;
  reportsForView = [{...terminal, state: "error"}];
  conversation = c({state: "blocked", resumeAdmission: {allowed: true}, blockReason: "hara_runtime_failure_v1=" + JSON.stringify({
    runtime: "claude", kind: "runtime_failed", admissionReason: "instruction_import_unverified", version: null,
    loginSource: "unknown", homeMatchesAccount: null, elapsedMs: 0, retryAtMs: 0, consecutiveFailures: 0,
  })});
  for (const lang of ["en", "zh-Hans", "zh-Hant"]) {
    const html = render(lang);
    assert.match(html, /data-wait-failure="instruction-import-unverified"/);
    assert.ok(html.includes(makeT(lang)("ws.wait.instructionImportUnverified", {engine: "Claude"})));
    assert.doesNotMatch(html.split("<dialog")[0], /<button|hara_runtime_failure_v1|instruction_import_unverified/);
  }
  admissionSupported = false;
  assert.doesNotMatch(render(), /data-wait-failure="instruction-import-unverified"/);
});

test("native admission accepts a negotiated reason for the current terminal attempt only", () => {
  const mark = value => "hara_runtime_failure_v1=" + JSON.stringify(value);
  for (const [id, engine, admissionReason, kind] of [
    ["gemini", "Gemini", "prompt_reference_refused", "runtime_permission_denied"],
    ["cursor", "Cursor", "prompt_reference_refused", "runtime_permission_denied"],
    ["agy", "Antigravity", "prompt_reference_refused", "runtime_permission_denied"],
    ["copilot", "Copilot", "copilot_paused", "runtime_permission_denied"],
    ["claude", "Claude", "instruction_import_unverified", "runtime_failed"],
    ["gemini", "Gemini", "instruction_import_unverified", "runtime_failed"],
  ]) {
    // No legacy timing, version, login, or model signature is required.
    const diagnostic = {runtime: id, kind, admissionReason, version: "9.8.7", loginSource: "isolated",
      homeMatchesAccount: false, elapsedMs: 317, retryAtMs: 0, consecutiveFailures: 2};
    const conversation = c({state: "blocked", blockReason: mark(diagnostic)});
    const stage = report({state: "error", durationMs: 90, errorKind: kind,
      runtime: {id, loginSource: "host", version: "1.2.3", model: "fixture-model", effort: null},
      events: [event({kind: "complete", phase: "mark", call: null, outcome: "error", errorKind: kind})]});
    const agent = {agentId: ids.agentId, state: "active", runtime: {id}};
    const workspace = {workspaceId: ids.workspaceId, resourceGeneration: ids.resourceGeneration,
      selectedAgentId: ids.agentId, syntheticOnly: false, executionMode: "workspace", conversation, agents: [agent]};
    const view = {workspace};
    assert.deepEqual(currentRuntimeAdmission(view, [stage], true, false), {report: stage, reason: admissionReason, engine});
    assert.equal(currentRuntimeAdmission(view, [stage], false, false), null);
    assert.equal(currentRuntimeAdmission(view, [stage], true, true), null);
    for (const flag of ["loading", "sending", "pendingUnknown", "runtimeChanging", "freshTask"]) {
      assert.equal(currentRuntimeAdmission({workspace, [flag]: true}, [stage], true, false), null);
    }
    for (const failure of [{admissionReason: undefined}, {admissionReason: "future_unknown"},
      {admissionReason: "other_reason"}, {kind: "runtime_auth_required"}, {runtime: "kimi"}]) {
      const changed = {...workspace, conversation: {...conversation, blockReason: mark({...diagnostic, ...failure})}};
      assert.equal(currentRuntimeAdmission({workspace: changed}, [stage], true, false), null);
    }
    for (const wrongStage of [{sessionId: uuid(91)}, {runId: uuid(92)}, {agentId: uuid(93)},
      {resourceGeneration: uuid(94)}, {workspaceId: uuid(95)}, {errorKind: "timeout"}, {droppedEvents: 1},
      {events: [...stage.events, event({kind: "spawn"})]}]) {
      assert.equal(currentRuntimeAdmission(view, [{...stage, ...wrongStage}], true, false), null);
    }
    assert.equal(currentRuntimeAdmission(view, [stage, {...stage, attemptId: uuid(96), state: "running"}], true, false), null);
    assert.equal(currentRuntimeAdmission({workspace: {...workspace, syntheticOnly: true}}, [stage], true, false), null);
    assert.equal(currentRuntimeAdmission({workspace: {...workspace, conversation: c({state: "running", blockReason: mark(diagnostic)})}}, [stage], true, false), null);
    assert.equal(currentRuntimeAdmission({workspace: {...workspace, agents: [{...agent, runtime: {id: "kimi"}}]}}, [stage], true, false), null);
  }
});


test("agy native refusal requires a negotiated current terminal report with actual completed spawn", () => {
  const mark = row => "hara_runtime_failure_v1=" + JSON.stringify(row);
  for (const admissionReason of ["agy_controlled_permission_cancelled","agy_permission_cancelled","agy_resource_out_of_scope","agy_native_tool_forbidden","agy_native_scheduler_forbidden"]) {
    const kind="runtime_permission_denied", diagnostic={runtime:"agy",kind,admissionReason,version:"1.5.25",loginSource:"host",homeMatchesAccount:true,elapsedMs:8000,retryAtMs:0,consecutiveFailures:1};
    const conversation=c({state:"blocked",blockReason:mark(diagnostic)});
    const stage=report({state:"error",durationMs:8000,errorKind:kind,runtime:{id:"agy",loginSource:"host",version:"1.5.25",model:null,effort:null},
      events:[event({kind:"spawn",phase:"end",outcome:"completed",call:null}),event({kind:"complete",phase:"mark",outcome:"error",errorKind:kind,call:null})]});
    const workspace={workspaceId:ids.workspaceId,resourceGeneration:ids.resourceGeneration,selectedAgentId:ids.agentId,syntheticOnly:false,executionMode:"workspace",conversation,agents:[{agentId:ids.agentId,state:"active",runtime:{id:"agy"}}]};
    assert.equal(currentRuntimeAdmission({workspace},[stage],true,false)?.reason,admissionReason);
    assert.equal(currentRuntimeAdmission({workspace},[stage],false,false),null);
    assert.equal(currentRuntimeAdmission({workspace},[{...stage,events:stage.events.slice(1)}],true,false),null);
    assert.equal(currentRuntimeAdmission({workspace},[{...stage,runId:uuid(99)}],true,false),null);
  }
  assert.deepEqual(failureActions("runtime_permission_denied"),[]);
});


test("agy admission failures offer distinct permission and schedule navigation", () => {
  const stage=report({state:"error",errorKind:"runtime_permission_denied",runtime:{id:"agy",loginSource:"host",version:"1.5.25",model:null,effort:null},
    events:[event({kind:"spawn",phase:"end",outcome:"completed",call:null})]});
  assert.equal(runtimeAdmissionAction(true,stage,"agy_controlled_permission_cancelled","runtime_permission_denied",true),"permission-settings");
  assert.equal(runtimeAdmissionAction(true,stage,"agy_controlled_permission_cancelled","runtime_permission_denied",false),null);
  assert.equal(runtimeAdmissionAction(false,stage,"agy_controlled_permission_cancelled","runtime_permission_denied",true),"permission-settings");
  assert.equal(runtimeAdmissionAction(true,stage,"agy_native_scheduler_forbidden","runtime_permission_denied",false),"schedule-status");
  assert.equal(runtimeAdmissionAction(false,stage,"agy_native_scheduler_forbidden","runtime_permission_denied",true),null);
  for (const reason of [undefined, "agy_resource_out_of_scope", "agy_permission_cancelled", "agy_native_tool_forbidden", "future_reason", "prompt_reference_refused"]) {
    assert.equal(runtimeAdmissionAction(true,stage,reason,"runtime_permission_denied",true),null);
  }
  assert.equal(runtimeAdmissionAction(true,stage,"agy_controlled_permission_cancelled","runtime_network",true),null);
  assert.equal(runtimeAdmissionAction(true,{...stage,runtime:{...stage.runtime,id:"claude"}},"agy_controlled_permission_cancelled","runtime_permission_denied",true),null);
});
