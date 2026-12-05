// Optional exact-Core integration; only a private fixture Host and loopback wire provider.
// HARA_REPLY_PAIR_CORE_DIST must denote the locally compiled, reviewed Core tree.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {pathToFileURL} from "node:url";
import {WorkspaceDevConnectionClient} from "../src/workspace-dev-rpc.ts";
import {WorkspaceDevModel} from "../src/workspace-dev-state.ts";
import {REPLY_TO_CAPABILITY} from "../src/workspace-reply-to.ts";

const coreDist=process.env.HARA_REPLY_PAIR_CORE_DIST;
const earlier="Earlier visible answer ① for the reference fixture.";
const stream=(provider,text)=>{
  if(provider==="openai")return [
    {id:"fixture",object:"chat.completion.chunk",created:1,model:"local",choices:[{index:0,delta:{role:"assistant",content:text},finish_reason:null}]},
    {id:"fixture",object:"chat.completion.chunk",created:1,model:"local",choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:10,completion_tokens:4}}
  ].map(frame=>"data: "+JSON.stringify(frame)+"\n\n").join("")+"data: [DONE]\n\n";
  const frames=[{type:"message_start",message:{id:"msg_fixture",type:"message",role:"assistant",content:[],model:"claude-local",stop_reason:null,stop_sequence:null,usage:{input_tokens:10,output_tokens:0}}},
    {type:"content_block_start",index:0,content_block:{type:"text",text:""}},
    {type:"content_block_delta",index:0,delta:{type:"text_delta",text}},
    {type:"content_block_stop",index:0},{type:"message_delta",delta:{stop_reason:"end_turn",stop_sequence:null},usage:{output_tokens:4}},{type:"message_stop"}];
  return frames.map(frame=>"event: "+frame.type+"\ndata: "+JSON.stringify(frame)+"\n\n").join("");
};
async function until(check){
  const end=Date.now()+30000;
  while(Date.now()<end){const result=await check();if(result)return result;await new Promise(r=>setTimeout(r,40));}
  throw new Error("fixture did not settle");
}
for(const provider of ["openai","anthropic"])test("Desk model and exact Core "+provider+" negotiated controlled Pi reply over real loopback wire",{skip:!coreDist},async()=>{
  const {startLocalWorkspaceServe}=await import(pathToFileURL(join(coreDist,"serve/local-workspace.js")).href);
  const {MemoryCredentialVault}=await import(pathToFileURL(join(coreDist,"workspace/credential-vault.js")).href);
  const home=fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(),"desk-reply-pair-"))),root=join(home,"host");fs.mkdirSync(root,{mode:0o700});
  const requests=[], sends=[];
  const server=createServer(async(req,res)=>{
    if(req.method!=="POST"){res.writeHead(404).end();return;}
    let body="";for await(const chunk of req){body+=chunk;if(body.length>2_000_000){res.writeHead(413).end();return;}}
    try{requests.push(JSON.parse(body));}catch{res.writeHead(400).end();return;}
    res.writeHead(200,{"content-type":"text/event-stream"});res.end(stream(provider,requests.length===1?earlier:"A distinct answer."));
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  let handle,client,legacy;
  try{
    handle=await startLocalWorkspaceServe({host:"127.0.0.1",port:0,cwd:root},{root,hostHome:root,discoveryHome:home,legacySourceHome:root,mode:"workspace",version:"fixture",credentialVault:new MemoryCredentialVault()});
    const info={port:handle.port,token:handle.token,instanceId:"fixture",root,syntheticOnly:false,executionMode:"workspace"};
    client=new WorkspaceDevConnectionClient(info,()=>{});await client.initialize(info.token,undefined,true);assert.equal(client.supportsCapability(REPLY_TO_CAPABILITY),true);
    legacy=new WorkspaceDevConnectionClient(info,()=>{});await legacy.initialize(info.token,undefined,false);assert.equal(legacy.supportsCapability(REPLY_TO_CAPABILITY),false);
    const directory=await client.request("workspace.list",{});
    const view=await client.request("workspace.create",{label:"Desk reply pair",expectedRevision:directory.revision});
    const rpc={supportsCapability:n=>client.supportsCapability(n),request(method,params){
      if(method==="workspace.session.send")sends.push(structuredClone(params));
      return client.request(method,params);
    }};
    const model=new WorkspaceDevModel(rpc,randomUUID,false,"workspace");
    await model.selectWorkspace(view.workspaceId);
    assert.equal(model.getSnapshot().workspace?.workspaceId,view.workspaceId);
    const agent=view.agents.find(row=>row.agentId===view.selectedAgentId);
    const scope={workspaceId:view.workspaceId,expectedGeneration:view.resourceGeneration,agentId:view.selectedAgentId};
    if(agent.permissionTier!=="controlled")await client.request("workspace.agents.setPermissionTier",{...scope,configRevision:agent.configRevision,agentEpoch:agent.agentEpoch,permissionTier:"controlled"});
    await client.request("workspace.connection.add",{workspaceId:scope.workspaceId,expectedGeneration:scope.expectedGeneration,expectedRevision:0,input:{label:"Loopback",provider,apiKey:"fixture-only-opaque-key",defaultModel:provider==="openai"?"fixture-local":"claude-local",baseURL:"http://127.0.0.1:"+server.address().port+(provider==="openai"?"/v1":"")}});
    await model.refresh();await model.prepareReplyIndex();
    assert.equal(model.getSnapshot().workspace.conversation.replyIndex.state,"ready");
    assert.equal(model.replyActionsAvailable(),true);
    model.setDraft("Hello");await model.send();
    const settle=async(n)=>until(async()=>{await model.refresh();const c=model.getSnapshot().workspace.conversation;return requests.length===n&&c.history.some(row=>row.role==="assistant"&&row.text===(n===1?earlier:"A distinct answer."))&&!["running","draining"].includes(c.state)?c:null;});
    const first=await settle(1), target=first.history.find(row=>row.role==="assistant"&&row.text===earlier);
    assert.equal(model.replyAction(target.messageId),"ready");assert.equal(await model.chooseReply(target.messageId),true);
    assert.equal(model.getSnapshot().replySelection.reference.preview,earlier);
    // A real same-scope refresh must preserve the chosen reference after fresh Core authorization.
    model.setDraft("你好");await model.refresh();
    assert.equal(model.getSnapshot().replySelection.reference.messageId,target.messageId);
    assert.equal(model.getSnapshot().replySelection.reference.preview,earlier);
    assert.equal(model.getSnapshot().replyNotice,null);assert.equal(model.getSnapshot().draft,"你好");
    await model.send();const second=await settle(2);
    assert.equal(sends.length,2);assert.equal(sends[1].message,"你好");assert.deepEqual(sends[1].replyTo,{sessionId:first.sessionId,epoch:first.replyIndex.epoch,messageId:target.messageId});
    assert.equal(sends[1].expectedConversationRevision,first.revision);assert.equal(JSON.stringify(sends[1]).includes(earlier),false);
    const wire=JSON.stringify(requests[1]);assert.match(wire,/The user selected this earlier message/);assert.equal(wire.match(/<hara-reply-to>/g).length,1);assert.ok(wire.includes(earlier));
    const quoted=second.history.findLast(row=>row.role==="user");assert.equal(quoted.content,"你好");assert.equal(quoted.replyTo.preview,earlier);
    assert.equal(await model.verifyReplyJump(target.messageId),true);
    await legacy.request("workspace.select",{workspaceId:view.workspaceId,expectedRevision:(await legacy.request("workspace.list",{})).revision});
    await legacy.request("workspace.agent.select",scope);
    const old=(await legacy.request("workspace.snapshot",{workspaceId:view.workspaceId,agentId:view.selectedAgentId})).conversation;
    assert.equal(old.replyIndex,undefined);assert.equal(old.history.some(row=>row.replyTo!==undefined||row.messageId!==undefined),false);
    const receipt=await client.request("workspace.session.receipt",{...scope,requestId:sends[1].requestId});
    assert.equal(receipt.state,"accepted");assert.equal(receipt.reason,"reply_to");
    model.closeReplyView();assert.equal(model.getSnapshot().workspace.conversation.history.some(row=>row.replyTo),false);
  }finally{
    client?.close();legacy?.close();await handle?.close();server.closeAllConnections();await new Promise(r=>server.close(r));
    fs.rmSync(home,{recursive:true,force:true});
  }
});
