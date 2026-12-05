import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import { parsePreviewRef, parsePreviewReady, visiblePreviewText, previewCsvCopy, messageRangeAllowed } from "../src/workspace-file-preview.ts";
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
test("preview is local component state, excluded from selection, transcript search and copy; no production hook",()=>{
 const source=p=>readFileSync(new URL(p,import.meta.url),"utf8");
 const ui=source("../src/WorkspaceFilePreview.tsx");
 assert.match(ui,/useState<\{ scope: string; referenceId: string; value: PreviewReady \}/);
 assert.match(ui,/setView\(null\)/); assert.match(ui,/native\.onInvalidated/); assert.match(ui,/data-hara-file-preview/);
 assert.doesNotMatch(ui,/localStorage|sessionStorage|indexedDB|console\.|globalThis|dangerouslySetInnerHTML/);
 assert.match(source("../src/MessageActions.tsx"),/messageRangeAllowed\(body\.current, range\)/);
 assert.match(source("../src/workspace-conversation-actions.ts"),/data-hara-file-preview/);
 assert.doesNotMatch(source("../src-tauri/src/lib.rs"),/workspace_file_preview::[a-z_]+,?/);
 assert.doesNotMatch(source("../src/WorkspaceLocalDev.tsx"),/WorkspaceFilePreview/);
});
