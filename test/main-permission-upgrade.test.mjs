import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { mainPermissionUpgrade } from "../src/workspace-main-permission-upgrade.ts";
import { DEFAULT_RUNTIME_PLATFORM } from "../src/runtime-platform.ts";
import { makeT } from "../src/i18n.ts";

function fixture({ supported=true, platform=DEFAULT_RUNTIME_PLATFORM, kind="main", tier="controlled", state="completed", ackLost=false, reject=false, mode="workspace" }={}) {
  const syntheticOnly=mode!=="workspace";
  let revision=2, generation="gen-1", permission=tier, conversationState=state, interactions=[], calls=[];
  const snapshot=id=>({workspaceId:id, resourceGeneration:generation, selectedAgentId:"main-agent", label:id,
    agents:[{agentId:"main-agent", kind, state:"active", configRevision:revision, agentEpoch:1, permissionTier:permission,
      identity:{displayName:"Main Hara"}, runtime:{id:"agy",label:"Antigravity",available:true}}],
    connections:{revision:1,defaultConnectionId:null,connections:[]}, approvals:[], syntheticOnly, executionMode:mode,
    conversation:{revision:1,state:conversationState,sessionId:id+"-session",taskId:"old-task",runId:"old-run",taskState:"completed",
      objective:"fixture",history:[],pastTaskCount:0,completion:null,usage:{modelCalls:0,inputTokens:0,outputTokens:0},
      runUsage:{modelCalls:0,inputTokens:0,outputTokens:0},permissionTier:"controlled",pendingInteractions:interactions}});
  const rpc={supportsCapability:c=>supported&&c==="workspace.runtime-permissions.v1", runtimePlatform:()=>platform,
    async request(method,params) { calls.push({method,params});
      if(method==="workspace.list")return{revision:1,activeWorkspaceId:null,syntheticOnly,executionMode:mode,
        workspaces:["A","B"].map(workspaceId=>({workspaceId,label:workspaceId,active:true,role:"OWNER"}))};
      if(method==="workspace.agents.setPermissionTier"){if(reject)throw Error("rejected");permission=params.permissionTier;revision++;
        if(ackLost)throw Error("lost ACK");return{};}
      if(["workspace.select","workspace.snapshot","workspace.agent.select"].includes(method))return snapshot(params.workspaceId);
      return {};
    }};
  const model=new WorkspaceDevModel(rpc,()=> "fixture-nonce",syntheticOnly,mode);
  const offer=()=>mainPermissionUpgrade(model.getSnapshot(),supported,platform);
  return {model, offer, ready:()=>model.selectWorkspace("A"), mutations:()=>calls.filter(x=>x.method==="workspace.agents.setPermissionTier"),
    setState:v=>conversationState=v, setGeneration:v=>generation=v, setRevision:v=>revision=v, setInteractions:v=>interactions=v};
}

const bundle=await build({stdin:{contents:'export {WorkspaceMainPermissionUpgrade} from "./src/WorkspaceMainPermissionUpgrade.tsx";',loader:"tsx",resolveDir:fileURLToPath(new URL("../",import.meta.url))},
  bundle:true,platform:"node",format:"cjs",jsx:"automatic",external:["react"],write:false});
const require=createRequire(import.meta.url),module={exports:{}};
new Function("require","module","exports",bundle.outputFiles[0].text)(require,module,module.exports);
const {createElement}=require("react"),{renderToStaticMarkup}=require("react-dom/server");

function render(f,locale="en",disconnected=false) {
  return renderToStaticMarkup(createElement(module.exports.WorkspaceMainPermissionUpgrade,{model:f.model,view:f.model.getSnapshot(),t:makeT(locale),disconnected}));
}
test("legacy controlled main is shown in all three languages, load/render/refresh never changes it",async()=>{
  const f=fixture();await f.ready();await f.model.refresh();
  for(const locale of ["en","zh-Hans","zh-Hant"]) {
    const t=makeT(locale),html=render(f,locale);
    assert.ok(html.includes(t("ws.permissions.mainUpgradeNote")));assert.ok(html.includes(t("ws.permissions.mainUpgradeAction")));
    assert.doesNotMatch(html,/disabled|ws\.permissions\./);
  }
  assert.equal(f.mutations().length,0);
  const target=f.offer().target;
  await Promise.all([f.model.upgradeMainPermissionTier(target),f.model.upgradeMainPermissionTier(target)]);
  assert.deepEqual(f.mutations().map(c=>c.params),[{workspaceId:"A",expectedGeneration:"gen-1",agentId:"main-agent",permissionTier:"full-protected",configRevision:2,agentEpoch:1}]);
  assert.equal(f.model.getSnapshot().workspace.conversation.permissionTier,"controlled","old run stays frozen");
  assert.equal(render(f),"");assert.equal(f.offer(),null);
});
test("only active controlled main in real workspace with ACK and Seatbelt has an offer",async()=>{
  for(const options of [{supported:false},{platform:{writeProtection:"none",permissionTiers:["controlled"]}},{kind:"colleague"},{tier:"full-protected"},{tier:undefined},{mode:"synthetic"}]){
    // Missing permission is represented by an explicit null, not fixture default.
    if("tier" in options && options.tier===undefined)options.tier=null;
    const f=fixture(options);await f.ready();assert.equal(render(f),"");assert.equal(f.mutations().length,0);
  }
});
test("active run / pending interaction / disconnected UI cannot upgrade",async()=>{
  for(const state of ["running","draining"]) {const f=fixture({state});await f.ready();assert.match(render(f),/disabled/);await f.model.upgradeMainPermissionTier(f.offer().target);assert.equal(f.mutations().length,0);}
  const f=fixture();await f.ready();assert.match(render(f,"en",true),/disabled/);
  f.setInteractions([{kind:"ask_user_question",requestId:"question"}]);await f.model.refresh();
  assert.match(render(f),/disabled/);await f.model.upgradeMainPermissionTier(f.offer().target);assert.equal(f.mutations().length,0);
});
test("stale scope, generation or revision never issues a mutation",async()=>{
  for(const change of [async f=>f.model.selectWorkspace("B"),async f=>{f.setGeneration("gen-2");await f.model.refresh();},async f=>{f.setRevision(3);await f.model.refresh();}]){
    const f=fixture();await f.ready();const target=f.offer().target;await change(f);await f.model.upgradeMainPermissionTier(target);assert.equal(f.mutations().length,0);
  }
});
test("lost ACK performs readback, never resends or claims an unconfirmed change",async()=>{
  for(const options of [{ackLost:true},{reject:true}]){
    const f=fixture(options);await f.ready();const target=f.offer().target;
    await f.model.upgradeMainPermissionTier(target);assert.equal(f.mutations().length,1);
    if(options.ackLost){assert.equal(f.offer(),null);assert.equal(f.model.getSnapshot().error,"");}
    else{assert.ok(f.offer());assert.equal(f.model.getSnapshot().error,"ws.permissions.mainUpgradeUnconfirmed");}
  }
});
