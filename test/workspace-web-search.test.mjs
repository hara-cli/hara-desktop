import {test} from "node:test";
import assert from "node:assert/strict";
import {parseWebSearches,parseWebMarkers,parseWebSource,webSourceList} from "../src/workspace-web-search.ts";
const report={events:[{seq:1,kind:"tool_call",phase:"start",toolName:"web_search",source:"host"},{seq:2,kind:"tool_call",phase:"end",toolName:"web_search",source:"host"}]};
const source={n:1,url:"https://example.com/a",domain:"example.com",title:"Reference"};
const step={seq:1,query:"Example",sources:[source]};
test("contract and exact UTF-16 markers",()=>{
 const searches=parseWebSearches([step],report);
 assert.deepEqual(searches,[step]); assert.deepEqual(webSourceList(searches),[source]);
 assert.deepEqual(parseWebMarkers([{n:1,start:3,end:6}],searches,report,"😀 [1]"),[{n:1,start:3,end:6}]);
 assert.equal(parseWebMarkers([{n:1,start:2,end:5}],searches,report,"😀 [1]"),null);
});
test("unknown fields, denied hosts and schemes, secrets",()=>{
 for(const url of ["http://example.com/","https://localhost/","https://127.0.0.1/","https://[::1]/","https://example.com/?token=fixture","https://user:pass@example.com/","https://example.com/?next=https%3A%2F%2Fexample.org%2F%3Fsig%3Dx","https://example.com/%00"]) {
  assert.equal(parseWebSource({...source,url,domain:new URL(url).hostname}),null);
 }
 assert.equal(parseWebSource({...source,extra:"forged"}),null);
 assert.equal(parseWebSource({...source,domain:"other.example"}),null);
});
test("wrong step and mismatched source number",()=>{
 assert.equal(parseWebSearches([{...step,seq:2}],report),null);
 assert.equal(parseWebSearches([{...step,sources:[source,{...source,n:2}]}],report),null);
 assert.equal(parseWebSearches([{...step,sources:[source,{...source,url:"https://example.com/b"}]}],report),null);
});
test("hidden and truncated sources cannot attach markers; native cannot attach markers",()=>{
 for(const row of [{...step,hiddenSources:1},{...step,truncated:true}]) {
  const parsed=parseWebSearches([row],report); assert.ok(parsed);
  assert.equal(parseWebMarkers([{n:1,start:0,end:3}],parsed,report,"[1]"),null);
 }
 const native={events:report.events.map(e=>({...e,source:"native_event"}))};
 assert.equal(parseWebMarkers([{n:1,start:0,end:3}],[step],native,"[1]"),null);
});
test("missing source and wrong marker shape refuse",()=>{
 assert.equal(parseWebMarkers([{n:2,start:0,end:3}],[step],report,"[2]"),null);
 assert.equal(parseWebMarkers([{n:1,start:0,end:3,url:source.url}],[step],report,"[1]"),null);
});

import { citationMarkdown } from "../src/workspace-web-citation-markdown.ts";
import { parseConversationWork } from "../src/workspace-chat-work.ts";
import { checkedWork } from "../src/workspace-live-trace.ts";
const nonce="a".repeat(32);
const marker=(text,n=1,from=0)=>{const start=text.indexOf(`[${n}]`,from);return {n,start,end:start+String(n).length+2}};
test("citation binds only exact plain prose token, not HTML, code, references or accidental matches",()=>{
 const text="See source [1]. Again [1].";
 const row=marker(text,1,16);
 const res=citationMarkdown(text,text,[row],nonce);
 assert.equal(res.placeholders.length,1); assert.match(res.text,/See source \[1\]\. Again HARAWEB/);
 for(const text of ["`[1]`","[1](https://example.com/)","<span>[1]</span>","~~~md\n[1]\n~~~","[1]\n\n[1]: https://example.com/"]){
   assert.equal(citationMarkdown(text,text,[marker(text)],nonce).placeholders.length,0,text);
 }
 const forged="See source [1]. HARAWEB"+nonce+"C0END";
 assert.equal(citationMarkdown(forged,forged,[marker(forged)],nonce).placeholders.length,0);
});
test("file link substitution uses original offsets, does not consume overlapping citations",()=>{
 const text="a.md and [1].", p2={id:"x",label:"a.md",marker:"P2MARKER",start:0,end:4};
 const result=citationMarkdown(text,"P2MARKER and [1].",[marker(text)],nonce,[p2]);
 assert.equal(result.placeholders.length,1);assert.match(result.text,/P2MARKER and HARAWEB/);
 assert.equal(citationMarkdown(text,"corrupt and [1].",[marker(text)],nonce,[p2]).placeholders.length,0);
 const overlap={id:"x",label:"[1]",marker:"P2MARKER",start:9,end:12};
 assert.equal(citationMarkdown(text,"a.md and P2MARKER.",[marker(text)],nonce,[overlap]).placeholders.length,0);
});
test("completed work read requires capability and exact attempt, sources remain with invalid marker",()=>{
 const attemptId="10000000-0000-4000-8000-000000000001";
 const completed={state:"completed",attemptId,events:report.events.map(event=>({...event,call:99,outcome:event.phase==="end"?"completed":null}))};
 const value={version:1,attemptId,tools:[],webSearches:[step],webCitationMarkers:[{n:1,start:0,end:3}]};
 assert.equal(parseConversationWork(value,completed,false,false),null);
 const parsed=parseConversationWork(value,completed,false,false,true,"[1]");
 assert.equal(parsed.webCitationMarkers.length,1); assert.deepEqual(parsed.webSearches,[step]);
 assert.equal(parseConversationWork(value,completed,false,false,true,"[2]").webCitationMarkers,undefined);
 assert.equal(parseConversationWork({...value,attemptId:"x"},completed,false,false,true,"[1]"),null);
 const counted=checkedWork(completed,[],[],parsed.webSearches);
 assert.equal(counted.counts.search,1); assert.equal(counted.rows[0].webQuery,"Example");
});

test("ordered heading, emphasis and list prose can bind without treating Markdown links or code as citations",()=>{
 for(const text of ["# Heading [1]","See **source [1]**.","- Source [1]\n- Other"]){
  assert.equal(citationMarkdown(text,text,[marker(text)],nonce).placeholders.length,1,text);
 }
});

import { makeT } from "../src/i18n.ts";
test("r2 search step retains its own provenance, hides number ambiguity, and deduplicates reply source list",()=>{
 const other={n:2,url:"https://example.com/b",domain:"example.com",title:"B"};
 const a={...step,query:"\u2063HIDDEN\u2063",hiddenSources:1,truncated:true};
 const b={seq:3,query:"Second",sources:[source,other]};
 const events=[{seq:1,phase:"start",call:1},{seq:2,phase:"end",call:1},{seq:3,phase:"start",call:3},{seq:4,phase:"end",call:3}]
  .map(e=>({...e,kind:"tool_call",toolName:"web_search",source:"native_event",outcome:e.phase==="end"?"completed":null}));
 const done={state:"completed",events};
 const searches=parseWebSearches([a,b],done);
 assert.ok(searches); assert.deepEqual(webSourceList(searches),[source,other]);
 const result=checkedWork(done,[],[],searches);
 assert.equal(result.counts.search,2);
 assert.deepEqual(result.rows.map(row=>row.webSearch),searches);
 assert.equal(parseWebMarkers([{n:1,start:0,end:3}],searches,done,"[1]"),null);
 for(const [locale,copy] of [["en","Couldn’t open the browser."],["zh-Hans","没能打开浏览器。"],["zh-Hant","沒能打開瀏覽器。"]]){
  const t=makeT(locale); assert.equal(t("ws.web.openFailed"),copy);
  assert.ok(t("ws.web.queryHidden"));assert.ok(t("ws.web.truncated"));
 }
});

test("an invalid source drops only the unverified web extension and retains other authenticated work",()=>{
 const attemptId="10000000-0000-4000-8000-000000000001";
 const events=[...report.events,{seq:3,kind:"tool_call",phase:"end",source:"host",toolName:"workspace_memory_search",outcome:"completed"}];
 const done={state:"completed",attemptId,events};
 const baseline={version:1,attemptId,tools:[{endSeq:3,query:"Checked notes"}],
   changeSet:{files:[{root:"a".repeat(64),rel:"note.md",kind:"modify",adds:1,dels:0,omitted:"large"}],moreFiles:0,copyable:false}};
 const good={...baseline,webSearches:[step],webCitationMarkers:[{n:1,start:0,end:3}]};
 assert.deepEqual(parseConversationWork(good,done,false,false,true,"[1]")?.webSearches,[step]);
 const badSource={...source,n:2,url:"https://localhost/",domain:"localhost"};
 for(const bad of [{...good,webSearches:[{...step,sources:[source,badSource]}]},
   {...good,webSearches:[{...step,extra:"forged"}]}, {...good,webSearches:[]}]){
   assert.deepEqual(parseConversationWork(bad,done,false,false,true,"[1]"),baseline);
 }
 assert.equal(parseConversationWork(good,done,false,false,false,"[1]"),null);
 const malformedBase={...good,tools:[{endSeq:99,query:"forged"}]};
 assert.equal(parseConversationWork(malformedBase,done,false,false,true,"[1]"),null);
});

test("r2 simplified Chinese truncation sentence is punctuated",()=>{
  assert.equal(makeT("zh-Hans")("ws.web.truncated"),"还有更多结果没有列出。");
});
