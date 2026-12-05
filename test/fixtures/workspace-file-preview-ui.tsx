// Synthetic, loopback-only. Real saved-message component and native renderer
// adapter; neither real native code, Core, nor files are accessed.
import { useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { WorkspaceMessage } from "../../src/WorkspaceMessage";
import type { RuntimeStageReport } from "../../src/runtime-stage-events";
import { WorkspaceSavedFileLinks } from "../../src/WorkspaceSavedFileLinks";
import { WorkspacePreviewModalContext } from "../../src/WorkspaceFilePreview";
import { makeT } from "../../src/i18n";
import type { WorkspaceDevModel } from "../../src/workspace-dev-state";
import "../../src/App.css";
import "../../src/theme-light.css";
import "../../src/workspace-local-dev.css";
import "../../src/workspace-theme.css";
if (!import.meta.env.DEV || location.hostname !== "127.0.0.1") throw Error("Synthetic loopback fixture only");
const params=new URLSearchParams(location.search), workSource=params.get("source")==="work";
const format = params.get("format")==="csv"?"csv":"md";
const enabled = params.get("closed")!=="1";
const bindingId="a86409c3-bb67-4a54-bd6d-f6c3480bb7c4",name="fixture."+format;
const text="/fixture/"+name+":1",source={historyIndex:0,digest:"a".repeat(64)};
const calls:{cmd:string;request?:{action:string;id:string;locale?:string}}[]=[];
let serial=0, snapshot={workspace:{}}, current=true, notify=()=>{};
let referenceId="", pending:((value:unknown)=>void)|undefined;
const callbacks=new Map<number,(event:unknown)=>void>(), subscriptions=new Map<number,number>();
const authority={scope:"synthetic",bindingId,formats:[format]};
const report={state:"completed",attemptId:"f86409c3-bb67-4a54-bd6d-f6c3480bb7c4",events:[
  {kind:"tool_call",phase:"end",source:"host",outcome:"completed",seq:2,toolName:"workspace_read",parentSeq:null,parallelGroup:null,targetLabel:name}
]} as unknown as RuntimeStageReport;
function nextId(){return "prf1_"+format+"_"+(++serial).toString(16).padStart(32,"0");}

const model={
  subscribe(listener:()=>void){notify=listener;return()=>{notify=()=>{}};},
  getSnapshot:()=>snapshot,
  fileLinkScope:()=>"file-scope",
  filePreviewAuthority:()=>enabled&&current?authority:null,
  filePreviewNegotiated:()=>enabled&&current,
  savedFilePreviewCurrent:()=>enabled&&current,
  chatWorkScope:()=>current?"work-scope":"",
  chatWorkPreviewCurrent:()=>enabled&&current,
  async readChatWorkProjection(){
    const id=nextId();
    return {work:{version:1,attemptId:report.attemptId,tools:[{endSeq:2,ref:{root:bindingId,rel:name}}]},
      candidates:enabled?[{endSeq:2,candidate:{referenceId:id,format}}]:[]};
  },
  async fileLinkReferences(){
    const id=nextId();
    const references=[{referenceId:"b86409c3-bb67-4a54-bd6d-f6c3480bb7c4",start:0,end:text.length}];
    return enabled?{references,previewCandidates:[{format,referenceId:id,start:0,end:text.length}]}:{references};
  }
} as unknown as WorkspaceDevModel;
const fixture={
  calls, get serial(){return serial;}, get listeners(){return subscriptions.size;},
  confirm(){const done=pending;if(!done)throw Error("No request pending");pending=undefined;
    done({state:"ready",previewId:"prv1_"+format+"_"+"a".repeat(32),content:format==="md"?
      {kind:"md",presentation:"plain",complete:true,text:"<b>fixture-only</b>\u2065"}:
      {kind:"csv",shownRows:1,shownColumns:2,totalRows:1,moreRows:false,moreColumns:false,rows:[[{kind:"text",display:"=1+1"},{kind:"text",display:"fixture-only"}]]}});
  },
  invalidate(){for(const callback of subscriptions.values())callbacks.get(callback)?.({payload:{bindingId,referenceId}});},
  switchView(){current=false;snapshot={workspace:{}};notify();},
};
const runtime=window as unknown as Record<string,unknown>;
runtime.__HARA_PREVIEW_FIXTURE__=fixture;
runtime.__TAURI_INTERNALS__={
  transformCallback(fn:(event:unknown)=>void){const id=callbacks.size+1;callbacks.set(id,fn);return id;},
  async invoke(cmd:string,args:{request:{action:string;id:string;locale?:string};handler:number;eventId:number}){
    calls.push({cmd,request:args.request});
    if(cmd==="plugin:event|listen"){const id=args.handler;subscriptions.set(id,id);return id;}
    if(cmd==="plugin:event|unlisten"){subscriptions.delete(args.eventId);return null;}
    if(cmd==="workspace_file_link"&&args.request.action==="register")return {linkId:"c86409c3-bb67-4a54-bd6d-f6c3480bb7c4"};
    if(cmd!=="workspace_file_preview")throw Error("Unexpected fixture command");
    const req=args.request;
    if(req.action==="register")return {referenceId:req.id,format,name,bytes:21};
    if(req.action==="open"){referenceId=req.id;return new Promise(resolve=>{pending=resolve;});}
    if(req.action==="close"||req.action==="cancel")return null;
    throw Error("Unknown command");
  },
};
runtime.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(_event:string,id:number){subscriptions.delete(id);}};
function Fixture(){
  const [owner,setOwner]=useState<string|null>(null);
  const setVisible=useCallback((id:string,visible:boolean)=>setOwner(old=>visible?id:old===id?null:old),[]);
  return <WorkspacePreviewModalContext.Provider value={{owner,blocked:false,setVisible}}>
    <div className="hs wsd-app vg-app hd-redesign"><div className="hs-frame"><div className="hs-win">
      <main inert={owner!==null} style={{width:"min(680px,100%)",margin:"40px"}}>
        {workSource?<WorkspaceMessage text="Synthetic work result" locale="en" t={makeT("en")} work={{model,report,historyIndex:1}}>Synthetic work result</WorkspaceMessage>:
          <WorkspaceSavedFileLinks model={model} source={source} text={text} locale="en" t={makeT("en")} allowDocumentPreview render={(body,documentCards)=><WorkspaceMessage text={text} locale="en" t={makeT("en")} documentCards={documentCards}>{body}</WorkspaceMessage>} />}
      </main>
    </div></div></div>
  </WorkspacePreviewModalContext.Provider>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
