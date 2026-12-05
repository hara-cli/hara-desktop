import assert from "node:assert/strict";
import test from "node:test";
import {randomUUID} from "node:crypto";
import {WorkspaceDevModel} from "../src/workspace-dev-state.ts";
import {WorkspaceRpcWaitError} from "../src/workspace-dev-errors.ts";
import {REPLY_TO_CAPABILITY,readReplyReference,readReplyIndex,isReplyBody,replyRowAction,visibleReplyRow,replyTargetLocation} from "../src/workspace-reply-to.ts";

const generation=randomUUID(), sessionId=randomUUID(), epoch=randomUUID(), messageId=randomUUID();
const ref={state:"available",messageId,sourceRole:"assistant",preview:"Plain **text** <tag> ①",truncated:false};
const row={role:"assistant",text:"First answer",tools:[],messageId,canReply:true};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture({capability=true,tier="controlled",runtime="pi",index={state:"ready",epoch}}={}){
  let revision=4, history=[row], currentAgent="main";
  const handlers={}, calls=[];
  const agents=["main","other"].map(agentId=>({agentId,kind:agentId==="main"?"main":"colleague",state:"active",permissionTier:tier,identity:{displayName:agentId},runtime:{id:runtime,label:runtime,available:true}}));
  const snapshot=()=>({workspaceId:"ws",selectedAgentId:currentAgent,resourceGeneration:generation,label:"Fixture",syntheticOnly:false,executionMode:"workspace",agents,approvals:[],
    connections:{revision:1,defaultConnectionId:"fixture",connections:[]},conversation:{revision,state:"completed",sessionId,taskId:null,runId:null,taskState:null,objective:"",history,pastTaskCount:0,usage:{modelCalls:0,inputTokens:0,outputTokens:0},runUsage:{modelCalls:0,inputTokens:0,outputTokens:0},completion:null,replyIndex:index,canSendReply:true}});
  const rpc={supportsCapability:name=>capability&&name===REPLY_TO_CAPABILITY,async request(method,params){
    calls.push({method,params}); if(handlers[method])return handlers[method](params);
    if(method==="workspace.list")return {revision:2,syntheticOnly:false,executionMode:"workspace",workspaces:[{workspaceId:"ws",active:true,role:"OWNER"}]};
    if(method==="workspace.agent.select")currentAgent=params.agentId;
    if(["workspace.select","workspace.agent.select","workspace.snapshot"].includes(method))return snapshot();
    if(method==="workspace.session.replyPreview")return ref;
    if(method==="workspace.session.send")return {runId:"fixture-run",duplicate:false};
    return {};
  }};
  const model=new WorkspaceDevModel(rpc,randomUUID,false,"workspace");
  return {model,calls,handlers,snapshot,ready:()=>model.selectWorkspace("ws"),setHistory:v=>history=v,setIndex:v=>index=v,bump:()=>revision++,sends:()=>calls.filter(c=>c.method==="workspace.session.send")};
}
test("bounded closed preview and index shapes: UTF-8, Unicode scalars, lines and invisible characters",()=>{
  assert.deepEqual(readReplyReference(ref),ref);
  for(const preview of ["界".repeat(171),"a".repeat(241),"a\nb\nc\nd","a\u206a","a\u0000","a\ud800"," "]) assert.equal(readReplyReference({...ref,preview}),null);
  assert.equal(readReplyReference({...ref,messageId:"id"}),null);
  assert.equal(readReplyReference({...ref,extra:1}),null);
  for(const reason of ["removed","access_revoked","unavailable"]){assert.deepEqual(readReplyReference({state:"unavailable",reason}),{state:"unavailable",reason});assert.equal(readReplyReference({state:"unavailable",reason,preview:"old"}),null);}
  assert.deepEqual(readReplyIndex({state:"ready",epoch}),{state:"ready",epoch});
  assert.equal(readReplyIndex({state:"unavailable",epoch}),null);
});
test("8 KiB UTF-8 source bound, ID uniqueness and visible range; canReply only a hint",()=>{
  assert.equal(replyRowAction([row],0,messageId),"ready");
  assert.equal(replyRowAction([{...row,text:"界".repeat(2731)}],0,messageId),"too_long");
  assert.equal(replyRowAction([{...row,text:"x".repeat(8192)}],0,messageId),"ready");
  assert.equal(replyRowAction([{...row,text:"界".repeat(2731),canReply:false}],0,messageId),"too_long");
  assert.equal(replyRowAction([{...row,canReply:false}],0,messageId),null);
  assert.equal(visibleReplyRow([row,row],0,messageId),undefined);
  assert.equal(visibleReplyRow([row],1,messageId),undefined);
  assert.equal(replyRowAction([{...row,tools:[{}]}],0,messageId),null);
});
test("no affordance without negotiated controlled Pi; ordinary chat unchanged",async()=>{
  for(const options of [{capability:false},{tier:"full-protected"},{runtime:"claude"}]){
    const f=fixture(options);await f.ready();assert.equal(f.model.replyAction(messageId),null);
    assert.equal(await f.model.chooseReply(messageId),false); f.model.setDraft("ordinary");await f.model.send();
    assert.equal(f.sends().length,1);assert.equal(f.sends()[0].params.replyTo,undefined);
  }
});
test("explicit prepare at most once per selected session; successful response refreshes",async()=>{
  const f=fixture({index:{state:"unavailable",epoch:null}});await f.ready();
  f.handlers["workspace.session.replyIndex.prepare"]=()=>({state:"unavailable",reason:"unavailable"});
  await f.model.prepareReplyIndex();await f.model.prepareReplyIndex();await f.model.refresh();await f.model.prepareReplyIndex();
  assert.equal(f.calls.filter(c=>c.method==="workspace.session.replyIndex.prepare").length,1);
  assert.equal(f.model.replyAction(messageId),null);
  const g=fixture({index:{state:"unavailable",epoch:null}});await g.ready();
  g.handlers["workspace.session.replyIndex.prepare"]=()=>{g.setIndex({state:"ready",epoch});return {state:"ready",epoch,revision:4};};
  await g.model.prepareReplyIndex();assert.equal(g.model.replyAction(messageId),"ready");
});
test("fresh preview required; refused or pending preview cannot silently send text",async()=>{
  const f=fixture();await f.ready();f.model.setDraft("draft");
  const pending=deferred();f.handlers["workspace.session.replyPreview"]=()=>pending.promise;
  const choosing=f.model.chooseReply(messageId);await f.model.send();assert.equal(f.sends().length,0);
  pending.resolve({state:"unavailable",reason:"unavailable"});assert.equal(await choosing,false);
  assert.equal(f.model.getSnapshot().replyNotice,"unavailable");await f.model.send();assert.equal(f.sends().length,0);
  f.model.cancelReply();await f.model.send();assert.equal(f.sends().length,1);assert.equal(f.sends()[0].params.replyTo,undefined);
});
test("quote send has only stable reference + revision, never the preview or author",async()=>{
  const f=fixture();await f.ready();assert.equal(await f.model.chooseReply(messageId),true);
  f.model.setDraft("my own text");await f.model.send();
  const p=f.sends()[0].params;assert.deepEqual(p.replyTo,{sessionId,epoch,messageId});assert.equal(p.expectedConversationRevision,4);
  assert.equal(p.message,"my own text");assert.equal(p.source,"ui");assert.equal(JSON.stringify(p).includes(ref.preview),false);
  assert.equal(f.model.getSnapshot().draft,"");
});
test("both N3 envelopes and /continue cannot be sent with a quote",async()=>{
  for(const text of ["/continue","[HARA_DESKTOP_ACTIVE_WORK_OBJECT context] body","[Sent while you were working on the above — TRIAGE before continuing: body]"]){
    assert.equal(isReplyBody(text),false);const f=fixture();await f.ready();await f.model.chooseReply(messageId);f.model.setDraft(text);await f.model.send();
    assert.equal(f.sends().length,0);assert.equal(f.model.getSnapshot().draft,text);assert.equal(f.model.getSnapshot().replyNotice,"stale");
  }
});
test("real revision drift clears selection and old projected text with neutral notice; no implicit send",async()=>{
  const f=fixture();f.setHistory([row,{role:"user",content:"prior",messageId:randomUUID(),replyTo:ref,canReply:true}]);await f.ready();
  await f.model.chooseReply(messageId);f.model.setDraft("keep");
  const pending=deferred();f.handlers["workspace.snapshot"]=()=>pending.promise;
  const refresh=f.model.refresh();assert.equal(f.model.getSnapshot().replySelection,null);
  assert.equal(f.model.getSnapshot().replyChoosing,true);assert.equal(f.model.getSnapshot().replyNotice,null);
  assert.equal(f.model.getSnapshot().workspace.conversation.history[1].replyTo,undefined);
  f.setHistory([row,{role:"user",content:"prior",messageId:randomUUID(),replyTo:{state:"unavailable",reason:"access_revoked"}}]);f.bump();pending.resolve(f.snapshot());await refresh;
  assert.equal(f.model.getSnapshot().replyNotice,"changed");assert.equal(f.model.getSnapshot().replyChoosing,false);
  assert.equal(f.calls.filter(c=>c.method==="workspace.session.replyPreview").length,1);
  await f.model.send();assert.equal(f.sends().length,0);assert.equal(f.model.getSnapshot().replyNotice,"changed");assert.equal(f.model.getSnapshot().draft,"keep");
});
test("late A preview and jump cannot project in B, hidden and duplicate rows never jump",async()=>{
  const f=fixture();await f.ready();const pending=deferred();f.handlers["workspace.session.replyPreview"]=()=>pending.promise;
  const choose=f.model.chooseReply(messageId),jump=f.model.verifyReplyJump(messageId);
  await f.model.selectAgent("other");pending.resolve(ref);assert.equal(await choose,false);assert.equal(await jump,false);assert.equal(f.model.getSnapshot().replySelection,null);
  f.setHistory([row,row]);await f.model.refresh();assert.equal(await f.model.verifyReplyJump(messageId),false);
});
test("explicit refusal keeps draft; unknown delivery never downgrades or re-dispatches",async()=>{
  const f=fixture();await f.ready();await f.model.chooseReply(messageId);f.model.setDraft("keep");
  f.handlers["workspace.session.send"]=()=>{throw Object.assign(new Error("fixture refusal"),{code:-32602});};
  await f.model.send();assert.equal(f.model.getSnapshot().draft,"keep");assert.equal(f.model.getSnapshot().replyNotice,"stale");await f.model.refresh();assert.equal(f.model.getSnapshot().replyNotice,"stale");await f.model.send();assert.equal(f.sends().length,1);
  const g=fixture();await g.ready();await g.model.chooseReply(messageId);g.model.setDraft("keep");
  g.handlers["workspace.session.send"]=()=>{throw new WorkspaceRpcWaitError("workspace.session.send");};
  let reason=null;g.handlers["workspace.session.receipt"]=p=>({...p,resourceGeneration:generation,state:"accepted",runId:"fixture-run",reason});
  await g.model.send();assert.equal(g.model.getSnapshot().pendingUnknown,true);assert.equal(g.model.getSnapshot().draft,"keep");await g.model.send();assert.equal(g.sends().length,1);
  reason="reply_to";await g.model.verifyPending();assert.equal(g.model.getSnapshot().pendingUnknown,false);assert.equal(g.sends().length,1);
});

test("N1: an in-flight accepted reply remains a single dispatched run when changing view",async()=>{
  const f=fixture();await f.ready();await f.model.chooseReply(messageId);f.model.setDraft("quoted task");
  const pending=deferred();f.handlers["workspace.session.send"]=()=>pending.promise;
  const sending=f.model.send();assert.equal(f.sends().length,1);await f.model.selectAgent("other");
  f.model.setDraft("other draft");pending.resolve({runId:"accepted-run",duplicate:false});await sending;
  assert.equal(f.model.getSnapshot().workspace.selectedAgentId,"other");
  assert.equal(f.model.getSnapshot().draft,"other draft");
  assert.equal(f.model.getSnapshot().replySelection,null);
  assert.equal(f.calls.some(c=>/cancel|resume/.test(c.method)),false);
  assert.equal(f.sends().length,1);
});

test("a jump requires a fresh available response; a prior cached edge cannot authorize navigation",async()=>{
  const f=fixture();await f.ready();
  f.handlers["workspace.session.replyPreview"]=()=>({state:"unavailable",reason:"unavailable"});
  assert.equal(await f.model.verifyReplyJump(messageId),false);
  assert.equal(f.calls.filter(c=>c.method==="workspace.session.replyPreview").length,1);
  assert.equal(f.calls.filter(c=>c.method==="workspace.snapshot").length,1);
});

test("ordinary export fallback does not serialize quote projection or a second excerpt",async()=>{
  const {conversationMarkdown}=await import("../src/workspace-conversation-actions.ts");
  const body=conversationMarkdown([row,{role:"user",content:"new text",messageId:randomUUID(),replyTo:ref,canReply:true}],"Fixture",{historyStart:0,userLabel:"You"});
  assert.ok(body.includes("new text"));
  assert.equal(body.includes(ref.preview),false);
  assert.equal(body.includes(messageId),false);
  assert.equal(body.match(/First answer/g)?.length,1);
});

test("overview cache and return values never own a private-chat reply projection",async()=>{
  const f=fixture();f.setHistory([row,{role:"user",content:"prior",messageId:randomUUID(),replyTo:ref,canReply:true}]);await f.ready();
  f.handlers["workspace.snapshot"]=p=>({...f.snapshot(),selectedAgentId:p.agentId});
  const overview=await f.model.readOverview(f.model.getSnapshot().workspace);
  assert.equal(overview.snapshots.length,2);
  for(const s of overview.snapshots){
    assert.equal(s.conversation.replyIndex,undefined);assert.equal(s.conversation.canSendReply,undefined);
    assert.ok(s.conversation.history.every(row=>row.replyTo===undefined&&row.messageId===undefined&&row.canReply===undefined));
  }
  assert.equal(f.model.getSnapshot().workspace.conversation.history[1].replyTo.preview,ref.preview);
});

async function settleChecking(model){
  for(let i=0;i<40;i++){
    if(!model.getSnapshot().replyChoosing)return;
    await new Promise(r=>setImmediate(r));
  }
  assert.fail("reply revalidation did not settle");
}

test("other colleague notification retains the same selected reply, verifies fresh text and keeps draft",async()=>{
  const f=fixture();await f.ready();await f.model.chooseReply(messageId);f.model.setDraft("typing");
  const snap=deferred(), fresh=deferred();
  f.handlers["workspace.snapshot"]=()=>snap.promise;
  f.handlers["workspace.session.replyPreview"]=()=>fresh.promise;
  f.model.workspaceChanged("ws","other");
  const checking=f.model.getSnapshot();
  assert.equal(checking.replySelection,null);assert.equal(checking.replyChoosing,true);assert.equal(checking.replyNotice,null);
  assert.equal(checking.draft,"typing");
  await f.model.send();assert.equal(f.sends().length,0);
  snap.resolve(f.snapshot());await new Promise(r=>setImmediate(r));
  assert.equal(f.calls.filter(c=>c.method==="workspace.session.replyPreview").length,2);
  assert.equal(f.model.getSnapshot().replySelection,null);
  fresh.resolve({...ref,preview:"Fresh verified projection"});await settleChecking(f.model);
  const selected=f.model.getSnapshot();
  assert.equal(selected.replySelection.reference.messageId,messageId);
  assert.equal(selected.replySelection.reference.preview,"Fresh verified projection");
  assert.equal(selected.replySelection.scope,f.model.replyViewKey());assert.equal(selected.replyNotice,null);
  assert.equal(selected.draft,"typing");assert.equal(selected.workspace.conversation.revision,4);
  await f.model.send();assert.equal(f.sends().length,1);assert.deepEqual(f.sends()[0].params.replyTo,{sessionId,epoch,messageId});
  assert.equal(f.sends()[0].params.message,"typing");
});

test("other colleague notification during initial preview keeps checking without flashing an error",async()=>{
  const f=fixture();await f.ready();f.model.setDraft("typing");
  const old=deferred(), fresh=deferred(), snap=deferred();
  let count=0;const notices=[];
  f.model.subscribe(()=>notices.push(f.model.getSnapshot().replyNotice));
  f.handlers["workspace.session.replyPreview"]=()=>++count===1?old.promise:fresh.promise;
  f.handlers["workspace.snapshot"]=()=>snap.promise;
  const choosing=f.model.chooseReply(messageId);
  assert.equal(f.model.getSnapshot().replyChoosing,true);
  f.model.workspaceChanged("ws","other");
  assert.equal(f.model.getSnapshot().replyChoosing,true);
  assert.equal(f.model.getSnapshot().replyNotice,null);
  assert.equal(f.model.getSnapshot().replySelection,null);
  await f.model.send();assert.equal(f.sends().length,0);
  snap.resolve(f.snapshot());await new Promise(r=>setImmediate(r));
  assert.equal(count,2);
  old.resolve({...ref,preview:"late initial projection"});assert.equal(await choosing,false);
  assert.equal(f.model.getSnapshot().replySelection,null);
  assert.equal(f.model.getSnapshot().replyChoosing,true);
  fresh.resolve({...ref,preview:"fresh after notification"});await settleChecking(f.model);
  const selected=f.model.getSnapshot();
  assert.equal(selected.replySelection.reference.preview,"fresh after notification");
  assert.equal(selected.replySelection.scope,f.model.replyViewKey());
  assert.equal(selected.replyNotice,null);assert.equal(selected.draft,"typing");
  assert.ok(notices.every(notice=>notice===null),"no transient error before verified selection");
  await f.model.send();assert.equal(f.sends().length,1);
  assert.deepEqual(f.sends()[0].params.replyTo,{sessionId,epoch,messageId});
});

test("cancel or refusal of the first preview leaves no intent for a later refresh",async()=>{
  for(const action of ["cancel","refuse"]){
    const f=fixture();await f.ready();f.model.setDraft("keep");
    const old=deferred();
    f.handlers["workspace.session.replyPreview"]=()=>old.promise;
    const choosing=f.model.chooseReply(messageId);
    if(action==="cancel")f.model.cancelReply();
    old.resolve(action==="cancel"?ref:{state:"unavailable",reason:"unavailable"});
    assert.equal(await choosing,false);
    let reads=0;f.handlers["workspace.session.replyPreview"]=()=>{reads++;return ref;};
    await f.model.refresh();
    assert.equal(reads,0);assert.equal(f.model.getSnapshot().replySelection,null);
    assert.equal(f.model.getSnapshot().replyChoosing,false);
    assert.equal(f.model.getSnapshot().replyNotice,action==="cancel"?null:"unavailable");
    assert.equal(f.model.getSnapshot().draft,"keep");
  }
});

test("initial pending preview with actual scope drift cannot restore or silently send",async()=>{
  const f=fixture();await f.ready();f.model.setDraft("keep");
  const old=deferred();let count=0;
  f.handlers["workspace.session.replyPreview"]=()=>{count++;return old.promise;};
  const choosing=f.model.chooseReply(messageId);
  f.bump();await f.model.refresh();
  old.resolve(ref);assert.equal(await choosing,false);
  assert.equal(count,1);assert.equal(f.model.getSnapshot().replySelection,null);
  assert.equal(f.model.getSnapshot().replyChoosing,false);
  assert.equal(f.model.getSnapshot().replyNotice,"changed");
  await f.model.send();assert.equal(f.sends().length,0);assert.equal(f.model.getSnapshot().draft,"keep");
});

test("same revision does not retain a quote if epoch, eligibility, or authoritative preview changed",async()=>{
  for(const mutate of [
    f=>f.setIndex({state:"ready",epoch:randomUUID()}),
    f=>f.setHistory([{...row,canReply:false}]),
    f=>f.setHistory([]),
    f=>f.setHistory([row,row]),
    f=>{f.handlers["workspace.session.replyPreview"]=()=>({state:"unavailable",reason:"unavailable"});}
  ]){
    const f=fixture();await f.ready();await f.model.chooseReply(messageId);f.model.setDraft("keep");
    mutate(f);await f.model.refresh();
    assert.equal(f.model.getSnapshot().replySelection,null);
    assert.equal(f.model.getSnapshot().replyChoosing,false);assert.equal(f.model.getSnapshot().replyNotice,"changed");
    assert.equal(f.model.getSnapshot().draft,"keep");await f.model.send();assert.equal(f.sends().length,0);
  }
});

test("coalesced notifications retain intent but do not restore any late preview",async()=>{
  const f=fixture();await f.ready();await f.model.chooseReply(messageId);f.model.setDraft("keep");
  const old=deferred();let count=0;
  f.handlers["workspace.session.replyPreview"]=()=>++count===1?old.promise:{...ref,preview:"new verified"};
  const first=f.model.refresh();await new Promise(r=>setImmediate(r));assert.equal(count,1);
  f.model.workspaceChanged("ws","other");old.resolve({...ref,preview:"late old"});
  await first;await settleChecking(f.model);
  assert.equal(count,2);
  assert.equal(f.model.getSnapshot().replySelection.reference.preview,"new verified");assert.equal(f.model.getSnapshot().replyNotice,null);
});

test("explicit cancel or changing view during refresh revalidation cannot restore the old quote",async()=>{
  for(const action of ["cancel","switch"]){
    const f=fixture();await f.ready();await f.model.chooseReply(messageId);f.model.setDraft("keep");
    const late=deferred();f.handlers["workspace.session.replyPreview"]=()=>late.promise;
    const refresh=f.model.refresh();await new Promise(r=>setImmediate(r));
    assert.equal(f.model.getSnapshot().replyChoosing,true);
    if(action==="cancel")f.model.cancelReply();else await f.model.selectAgent("other");
    late.resolve(ref);await refresh;
    assert.equal(f.model.getSnapshot().replySelection,null);
    assert.equal(f.model.getSnapshot().replyChoosing,false);assert.equal(f.model.getSnapshot().replyNotice,null);
    if(action==="cancel")assert.equal(f.model.getSnapshot().draft,"keep");
    assert.equal(f.sends().length,0);
  }
});

test("a verified reference absent from loaded history is display-only; duplicate/wrong role stays unavailable",()=>{
  assert.equal(replyTargetLocation(ref,undefined,0,2),"not_loaded");
  assert.equal(replyTargetLocation(ref,null,0,2),"invalid");
  assert.equal(replyTargetLocation(ref,{row:{...row,messageId:randomUUID()},index:0},0,2),"invalid");
  assert.equal(replyTargetLocation(ref,{row:{role:"user",content:"x",messageId},index:0},0,2),"invalid");
  assert.equal(replyTargetLocation(ref,{row,index:0},1,2),"earlier");
  assert.equal(replyTargetLocation(ref,{row,index:1},1,2),"visible");
  assert.equal(replyTargetLocation(ref,{row,index:3},1,2),"not_loaded");
});

test("a refresh read failure does not claim a rejected send or silently downgrade the draft",async()=>{
  const f=fixture();await f.ready();await f.model.chooseReply(messageId);f.model.setDraft("keep");
  f.handlers["workspace.snapshot"]=()=>{throw new WorkspaceRpcWaitError("workspace.snapshot");};
  await f.model.refresh();assert.equal(f.model.getSnapshot().replySelection,null);
  assert.equal(f.model.getSnapshot().replyNotice,"changed");assert.equal(f.model.getSnapshot().replyChoosing,false);
  await f.model.send();assert.equal(f.sends().length,0);assert.equal(f.model.getSnapshot().draft,"keep");
  delete f.handlers["workspace.snapshot"];await f.model.refresh();
  assert.equal(await f.model.chooseReply(messageId),true);assert.equal(f.model.getSnapshot().replyNotice,null);
});

test("reply restored via refresh path bumps replyFocusSerial so composer regains focus; failed refresh does not",async()=>{
  // 1) Initial preview interrupted by background refresh: chooseReply returns false, restoreReplyAfterRefresh restores & bumps focus serial
  const f=fixture();await f.ready();
  const old=deferred(), fresh=deferred(), snap=deferred();
  let count=0;
  f.handlers["workspace.session.replyPreview"]=()=>++count===1?old.promise:fresh.promise;
  f.handlers["workspace.snapshot"]=()=>snap.promise;
  const beforeSerial=f.model.getSnapshot().replyFocusSerial??0;
  const choosing=f.model.chooseReply(messageId);
  f.model.workspaceChanged("ws","other");
  snap.resolve(f.snapshot());await new Promise(r=>setImmediate(r));
  old.resolve(ref);assert.equal(await choosing,false);
  assert.equal(f.model.getSnapshot().replyFocusSerial??0,beforeSerial);
  fresh.resolve({...ref,preview:"restored preview"});await settleChecking(f.model);
  const afterRestore=f.model.getSnapshot();
  assert.equal(afterRestore.replySelection?.reference.preview,"restored preview");
  assert.ok((afterRestore.replyFocusSerial??0)>beforeSerial,"refresh restore increments replyFocusSerial");

  // 2) Failed refresh (revision drift) must NOT increment replyFocusSerial
  const serialBeforeDrift=afterRestore.replyFocusSerial;
  delete f.handlers["workspace.snapshot"];
  f.bump();
  await f.model.refresh();
  assert.equal(f.model.getSnapshot().replySelection,null);
  assert.equal(f.model.getSnapshot().replyNotice,"changed");
  assert.equal(f.model.getSnapshot().replyFocusSerial,serialBeforeDrift,"failed refresh does not bump focus serial");
});
