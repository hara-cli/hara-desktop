import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { makeT } from "../src/i18n.ts";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY, agentRequiresWorkspaceConnection } from "../src/workspace-native-zero-connection.ts";
const require=createRequire(import.meta.url), root=fileURLToPath(new URL("../",import.meta.url));
const bundled=await build({stdin:{contents:'export {WorkspaceScreen} from "./src/WorkspaceLocalDev.tsx"; export {WorkspaceWaiting} from "./src/WorkspaceWaitTiming.tsx";',resolveDir:root,loader:"tsx"},
  bundle:true,format:"cjs",platform:"node",jsx:"automatic",external:["react"],loader:{".css":"empty",".svg":"dataurl"},write:false});
const module={exports:{}};new Function("require","module","exports",bundled.outputFiles[0].text)(require,module,module.exports);
const { createElement }=require("react"),{renderToStaticMarkup}=require("react-dom/server");

test("unknown or malformed engine IDs keep the connection requirement",()=>{
  for(const id of ["pi","hara","future-engine",undefined,null,["agy"],"AGY",""])assert.equal(agentRequiresWorkspaceConnection({runtime:{id}}),true);
  for(const id of ["agy","claude","codex","opencode","gemini","kimi","copilot","cursor","grok"])assert.equal(agentRequiresWorkspaceConnection({runtime:{id}}),false);
  assert.equal(agentRequiresWorkspaceConnection(null),true);
});
test("actual WorkspaceScreen and model show zero-connection native composer only after ACK, not Pi or blocked send",async()=>{
  for(const [runtimeId,ack,blocked,canType,canSend] of [
    ["agy",true,false,true,true],["claude",true,false,true,true],["codex",true,false,true,true],
    ["agy",false,false,false,false],["pi",true,false,false,false],["hara",true,false,false,false],
    ["future-engine",true,false,false,false],["agy",true,true,true,false]
  ]){
    const snapshot={workspaceId:"fixture",resourceGeneration:"generation",selectedAgentId:"main",label:"Synthetic workspace",syntheticOnly:false,executionMode:"workspace",
      agents:[{agentId:"main",kind:"main",state:"active",identity:{displayName:"Hara"},runtime:{id:runtimeId,label:"Fixture",available:!blocked}}],
      runtimeOptions:[{id:runtimeId,label:"Fixture",available:!blocked}],connections:{revision:1,defaultConnectionId:null,connections:[]},approvals:[],
      conversation:{revision:0,state:"completed",sessionId:"synthetic-session",taskId:null,runId:null,taskState:null,objective:"",history:[{role:"user",content:"Fixture"}],pastTaskCount:0,
        usage:{modelCalls:0,inputTokens:0,outputTokens:0},runUsage:{modelCalls:0,inputTokens:0,outputTokens:0},completion:null}};
    const rpc={supportsCapability:c=>ack&&c===WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY,async request(method){
      if(method==="workspace.list")return{revision:1,activeWorkspaceId:"fixture",workspaces:[{workspaceId:"fixture",label:"Synthetic workspace",role:"OWNER",active:true}],syntheticOnly:false,executionMode:"workspace"};
      if(method==="workspace.select")return structuredClone(snapshot);
      throw Error("unexpected RPC "+method);
    }};
    const model=new WorkspaceDevModel(rpc,()=> "fixture",false,"workspace");
    await model.selectWorkspace("fixture");model.setDraft("fixture text");
    const html=renderToStaticMarkup(createElement(module.exports.WorkspaceScreen,{model,disconnected:"",root:"/synthetic",mode:"workspace",onReconnect(){}}));
    assert.equal(html.includes("wsd-connect-card"),!canType,runtimeId);
    const input=html.match(/<textarea[^>]*id="workspace-composer-input"[^>]*>/)?.[0];
    const send=html.match(/<button[^>]*class="hs-send wsd-send"[^>]*>/)?.[0];
    assert.ok(input&&send,runtimeId);
    assert.equal(!/disabled/.test(input),canType,runtimeId);
    assert.equal(!/disabled/.test(send),canSend,runtimeId);
  }
});

test("rate limit resume follows negotiated selected native runtime without weakening Pi or runtimeBlocked",async()=>{
  const t=makeT("en");
  for(const [runtimeId,ack,blocked,expected] of [["agy",true,false,true],["agy",false,false,false],["pi",true,false,false],["agy",true,true,false]]){
    const rateLimit={runId:"00000000-0000-4000-8000-000000000001",resetAt:new Date(0).toISOString(),waitedOnce:true,state:"paused"};
    const snapshot={workspaceId:"fixture",resourceGeneration:"generation",selectedAgentId:"main",label:"Fixture",syntheticOnly:false,executionMode:"workspace",
      agents:[{agentId:"main",kind:"main",state:"active",identity:{displayName:"Hara"},runtime:{id:runtimeId,label:"Fixture",available:!blocked}}],
      runtimeOptions:[{id:runtimeId,label:"Fixture",available:!blocked}],connections:{revision:1,defaultConnectionId:null,connections:[]},approvals:[],
      conversation:{revision:1,state:"blocked",sessionId:"fixture-session",taskId:"fixture-task",runId:rateLimit.runId,taskState:"blocked",objective:"Fixture",
        history:[{role:"user",content:"Fixture"}],pastTaskCount:0,usage:{modelCalls:0,inputTokens:0,outputTokens:0},runUsage:{modelCalls:0,inputTokens:0,outputTokens:0},completion:null,
        resumeAdmission:{allowed:true,reason:null},rateLimit}};
    const rpc={supportsCapability:c=>ack&&c===WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY,async request(method){
      if(method==="workspace.list")return{revision:1,activeWorkspaceId:"fixture",workspaces:[{workspaceId:"fixture",label:"Fixture",role:"OWNER",active:true}],syntheticOnly:false,executionMode:"workspace"};
      if(method==="workspace.select")return structuredClone(snapshot);
      throw Error("unexpected RPC "+method);
    }};
    const model=new WorkspaceDevModel(rpc,()=> "fixture",false,"workspace");await model.selectWorkspace("fixture");
    const html=renderToStaticMarkup(createElement(module.exports.WorkspaceWaiting,{model,t,locale:"en",name:"Hara",runtime:runtimeId,disabled:false,onSettings(){},rateLimit}));
    assert.equal(html.includes(t("ws.resume.action")),expected,runtimeId);
  }
});
