import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import { parsePreviewRef, parsePreviewReady, visiblePreviewText, previewCsvCopy, messageRangeAllowed, previewCandidateName } from "../src/workspace-file-preview.ts";
const ref = { referenceId: "prf1_md_"+"a".repeat(32), format:"md", name:"fixture.md",bytes:7 };
const ready = { state:"ready", previewId:"prv1_md_"+"a".repeat(32),content:{kind:"md",presentation:"plain",complete:true,text:"fixture"} };
test("only closed typed ref and result; no path or cross-format ticket",()=>{
 assert.deepEqual(parsePreviewRef(ref),ref); assert.deepEqual(parsePreviewReady(ready,"md"),ready);
 for(const x of [{...ref,path:"fixture"},{...ref,referenceId:ready.previewId},{...ref,format:"csv"},{...ref,name:"other/fixture.md"},{...ref,bytes:1000001}]) assert.equal(parsePreviewRef(x),null);
 for(const x of [{...ready,origin:"fixture"},{...ready,previewId:ref.referenceId},{...ready,content:{...ready.content,text:"\ud800"}},{...ready,content:{...ready.content,complete:false}}]) assert.equal(parsePreviewReady(x,"md"),null);
 assert.equal(parsePreviewReady(ready,"csv"),null);
 assert.equal(visiblePreviewText("🙂\u200d\u202e"),"🙂\\u200d\\u202e");
});
test("CSV text-only projection and explicitly safe clipboard format",()=>{
 const cells=[{kind:"text",display:"=1+1"},{kind:"text",display:"12"},{kind:"text",display:"a,\"b\""}];
 const csv={state:"ready",previewId:"prv1_csv_"+"a".repeat(32),content:{kind:"csv",rows:[cells],shownRows:1,shownColumns:3,totalRows:1,moreRows:false,moreColumns:false}};
 assert.deepEqual(parsePreviewReady(csv,"csv"),csv);
 assert.equal(previewCsvCopy([cells]),`"'=1+1","12","'a,""b"""`);
 assert.equal(parsePreviewReady({...csv,content:{...csv.content,shownColumns:4}},"csv"),null);
});
test("message ranges reject preview-only, cross-boundary, and spanning selections",()=>{
 const outside={}, inside={}, preview={};
 const body={contains:n=>n===inside||n===preview,closest:()=>null,querySelectorAll:()=>[preview]};
 const range=(startContainer,endContainer,spans)=>({startContainer,endContainer,intersectsNode:n=>spans&&n===preview});
 assert.equal(messageRangeAllowed(body,range(inside,inside,false)),true);
 assert.equal(messageRangeAllowed(body,range(outside,inside,false)),false);
 assert.equal(messageRangeAllowed(body,range(inside,inside,true)),false);
 assert.equal(messageRangeAllowed({...body,closest:()=>preview},range(preview,preview,true)),false);
});
test("preview is local component state, excluded from selection, transcript search and copy; mounted only through the negotiated production sources",()=>{
 const source=p=>readFileSync(new URL(p,import.meta.url),"utf8");
 const ui=source("../src/WorkspaceFilePreview.tsx");
 assert.match(ui,/useState<PreviewView\|null>/);
 assert.match(ui,/setView\(null\)/); assert.match(ui,/native\.onInvalidated/); assert.match(ui,/data-hara-file-preview/);
 assert.doesNotMatch(ui,/localStorage|sessionStorage|indexedDB|console\.|globalThis|dangerouslySetInnerHTML/);
 assert.match(source("../src/MessageActions.tsx"),/messageRangeAllowed\(body\.current, range\)/);
 assert.match(source("../src/workspace-conversation-actions.ts"),/data-hara-file-preview/);
 assert.match(source("../src-tauri/src/lib.rs"),/#\[cfg\(all\(target_os = "macos", any\(feature = "workspace-preview-md", feature = "workspace-preview-csv"\)\)\)\]\s*workspace_file_preview::g2::workspace_file_preview,/);
 assert.match(source("../src/WorkspaceLocalDev.tsx"),/allowDocumentPreview=\{!showAuthor\}/);
 assert.match(source("../src/WorkspaceSavedFileLinks.tsx"),/<WorkspaceFilePreview/);
 assert.match(source("../src/WorkspaceMessage.tsx"),/<WorkspaceFilePreview/);
 assert.match(source("../src/workspace-dev-state.ts"),/filePreviewAuthority\(\)/);
 assert.match(ui,/const open=async\(\)=>\{/);
 assert.match(ui,/await registerPreviewCandidate\(candidate\)/);
 assert.match(ui,/await native.start\(file.referenceId\)/);
});

test("preview card labels use only a matching format and safe leaf name",()=>{
 const candidate={referenceId:ref.referenceId,format:"md"};
 assert.equal(previewCandidateName(candidate,"fixture.md"),"fixture.md");
 for(const name of ["../fixture.md","folder/fixture.md","fixture.csv","bad\u2065.md","bad\u202e.md"])
  assert.equal(previewCandidateName(candidate,name),null,name);
});

test("negotiated preview candidates are separated from strict legacy envelopes",async()=>{
 const {splitPreviewReferences,splitPreviewWork}=await import("../src/workspace-file-preview.ts");
 const text="/fixture/readme.md:1";
 const references=[{referenceId:"a86409c3-bb67-4a54-bd6d-f6c3480bb7c4",start:0,end:text.length}];
 const candidate={referenceId:ref.referenceId,format:"md"};
 const extended={references,previewCandidates:[{...candidate,start:0,end:text.length}]};
 assert.deepEqual(splitPreviewReferences(extended,text,true),{references,candidates:extended.previewCandidates});
 assert.deepEqual(splitPreviewReferences(extended,text,false),{references:[],candidates:[]});
 assert.deepEqual(splitPreviewReferences({references},text,false),{references,candidates:[]});
 for(const bad of [{...extended.previewCandidates[0],end:1},{...extended.previewCandidates[0],format:"csv"},{...extended.previewCandidates[0],path:text}]){
  assert.deepEqual(splitPreviewReferences({references,previewCandidates:[bad]},text,true),{references:[],candidates:[]});
 }
 const tool={endSeq:1,ref:{root:"fixture",rel:"readme.md"}},work={version:1,attemptId:"fixture",tools:[tool]};
 const rich={...work,tools:[{...tool,previewCandidate:candidate}]};
 assert.deepEqual(splitPreviewWork(rich,true),{work,candidates:[{endSeq:1,candidate}]});
 assert.deepEqual(splitPreviewWork(rich,false),{work:rich,candidates:[]});
 assert.equal(splitPreviewWork({...rich,tools:Array(257).fill(tool)},true).work,null);
 assert.equal(splitPreviewWork({...rich,tools:[{...rich.tools[0],previewCandidate:{...candidate,path:text}}]},true).work,null);
});

test("native bridge listens before opening, rejects late Ready after invalidation, and disposes a pending subscription",async()=>{
 const {nativePreviewSession}=await import("../src/workspace-file-preview-native.ts");
 const bindingId="a86409c3-bb67-4a54-bd6d-f6c3480bb7c4";
 let event,deliver,clears=0,stops=0;const calls=[];
 const transport={
  async subscribe(handler){event=handler;return()=>stops++;},
  async request(request){calls.push(request);return request.action==="open"?new Promise(r=>deliver=r):null;}
 };
 const session=nativePreviewSession(bindingId,ref,"en",()=>true,transport);
 const unsubscribe=session.onInvalidated(()=>clears++);
 const pending=session.start(ref.referenceId);
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(calls,[{action:"open",id:ref.referenceId,locale:"en"}]);
 event({bindingId:"other",referenceId:ref.referenceId});assert.equal(clears,0);
 event({bindingId,referenceId:ref.referenceId});assert.equal(clears,1);
 deliver(ready);assert.equal(await pending,null);
 assert.deepEqual(calls[1],{action:"close",id:ready.previewId});
 unsubscribe();assert.equal(stops,1);
 let subscribed,neverOpened=0,lateStops=0;
 const pendingTransport={subscribe:()=>new Promise(r=>subscribed=r),async request(req){if(req.action==="open")neverOpened++;return null;}};
 const abandoned=nativePreviewSession(bindingId,ref,"en",()=>true,pendingTransport);
 const off=abandoned.onInvalidated(()=>{});
 const start=abandoned.start(ref.referenceId);off();
 subscribed(()=>lateStops++);
 assert.equal(await start,null);assert.equal(neverOpened,0);assert.equal(lateStops,1);
});
