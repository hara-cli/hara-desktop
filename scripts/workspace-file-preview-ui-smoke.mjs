#!/usr/bin/env node
// Use the project-owned headless Chrome test pattern for genuine IntersectionObserver, DOM and React events.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { readDevToolsAnnouncement, stopOwnedBrowser } from "./browser-process.mjs";
if(!process.argv[2])throw Error("Explicit small evidence directory required");
const evidence=resolve(process.argv[2]);mkdirSync(evidence,{recursive:true,mode:0o700});
const profile=mkdtempSync(join(tmpdir(),"hara-preview-ui-chrome-"));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){
 const s=createServer();await new Promise((r,j)=>{s.once("error",j);s.listen(0,"127.0.0.1",r);});
 const p=s.address().port;await new Promise(r=>s.close(r));return p;
}
const vitePort=await freePort();
const base="http://127.0.0.1:"+vitePort;
const children=[]; let socket, vite, seq=0, sessionId;
const results=[], requests=new Map();

function send(method,params={}){
  const id=++seq;return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{requests.delete(id);reject(Error(method+" timeout"));},10000);
    requests.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));
  });
}
async function checkReady(url){for(let i=0;i<100;i++){try{const r=await fetch(url,{signal:AbortSignal.timeout(1000)});if(r.ok)return r;}catch{}await delay(100);}throw Error("Owned server unavailable "+url);}
async function evaluate(expression){const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
async function until(expression,label){for(let i=0;i<80;i++){if(await evaluate(expression)){results.push(label);return;}await delay(100);}throw Error(label+"; "+JSON.stringify(await evaluate("({text:document.body.innerText,calls:window.__HARA_PREVIEW_FIXTURE__?.calls})")));}
const state="window.__HARA_PREVIEW_FIXTURE__";
const callCount=action=>state+".calls.filter(x=>x.cmd==='workspace_file_preview'&&x.request?.action==="+JSON.stringify(action)+").length";
const card=".wsd-document-preview-card button";
const click=()=>evaluate("document.querySelector("+JSON.stringify(card)+").click()");
const hasDialog="!!document.querySelector('[role=dialog]')";
async function navigate(query=""){
 await send("Page.navigate",{url:base+"/test/fixtures/workspace-file-preview-ui.html"+query});
 await until("location.search==="+JSON.stringify(query)+" && !!"+state,"fixture loaded "+query);
}
try{
 const {createServer}=await import("vite");
 vite=await createServer({cacheDir:join(profile,"vite-cache"),server:{host:"127.0.0.1",port:vitePort,strictPort:true,hmr:false}});
 await vite.listen();
 const chromePath=[process.env.CHROME_PATH,"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/google-chrome","/usr/bin/chromium"].find(p=>p&&existsSync(p));
 if(!chromePath)throw Error("Existing Chrome required");
 const chrome=spawn(chromePath,["--headless=new","--use-mock-keychain","--password-store=basic","--disable-background-mode","--disable-background-networking","--disable-component-update","--disable-default-apps","--disable-extensions","--disable-gpu","--disable-sync","--no-default-browser-check","--no-first-run","--remote-debugging-port=0","--user-data-dir="+join(profile,"chrome"),"about:blank"],{stdio:["ignore","ignore","pipe"]});
 children.push(chrome);
 const websocket=await new Promise((resolve,reject)=>{
   let tail="";const timer=setTimeout(()=>reject(Error("Chrome startup timeout")),15000);
   chrome.stderr.on("data",chunk=>{const read=readDevToolsAnnouncement(tail,chunk);tail=read.tail;if(read.url){clearTimeout(timer);resolve(read.url);}});
   chrome.once("error",e=>{clearTimeout(timer);reject(e);});chrome.once("exit",()=>{clearTimeout(timer);reject(Error("Chrome exited"));});
 });
 socket=new WebSocket(websocket);
 await new Promise((r,j)=>{socket.addEventListener("open",r,{once:true});socket.addEventListener("error",j,{once:true});});
 socket.addEventListener("message",({data})=>{const m=JSON.parse(data);const p=requests.get(m.id);if(!p)return;requests.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);});
 const target=await send("Target.createTarget",{url:"about:blank"});
 sessionId=(await send("Target.attachToTarget",{targetId:target.targetId,flatten:true})).sessionId;
 await send("Runtime.enable");await send("Page.enable");
 await navigate();
 await until("!!document.querySelector("+JSON.stringify(card)+")","saved source mounts document card");
 await until(callCount("register")+"===0 && "+callCount("open")+"===0 && !"+hasDialog,"no automatic native registration or read");
 async function selectBody(label){
   await evaluate("document.querySelector('.hd-message-more summary').click()");
   await evaluate("Array.from(document.querySelectorAll('.hd-message-options button')).find(b=>b.textContent==='Select message text').click()");
   await until("!document.querySelector('.hs-bub [data-hara-file-preview]') && window.getSelection().rangeCount===1 && document.querySelector('.hs-bub').contains(window.getSelection().getRangeAt(0).startContainer) && document.querySelector('.hs-bub').contains(window.getSelection().getRangeAt(0).endContainer) && window.getSelection().toString().includes('/fixture/fixture.md:1') && !window.getSelection().toString().includes('fixture-only')",label);
   await evaluate("window.getSelection().removeAllRanges()");
 }
 await selectBody("actual Select message text works with unconfirmed card");
 await click();
 await until(callCount("register")+"===1 && "+callCount("open")+"===1 && "+state+".listeners===1 && !"+hasDialog,"click registers then opens with listener, confirmation pending");
 await evaluate(state+".confirm()");
 await until(hasDialog+" && document.querySelector('main').inert && document.querySelector('.wsd-document-preview-text').textContent.includes('<b>fixture-only</b>') && !document.querySelector('.wsd-document-preview-text b')","confirmed MD is plain and outside inert background");
 await evaluate("document.querySelector('[role=dialog] button').click()");
 await until("!"+hasDialog+" && !document.querySelector('main').inert && "+callCount("close")+"===0 && !!document.querySelector('.wsd-document-preview-thumbnail')","close shows only approved live thumbnail");
 await selectBody("actual Select message text excludes approved thumbnail");
 await click();
 await until(hasDialog+" && "+callCount("open")+"===1","thumbnail opens same approved display with no read");
 await evaluate("document.querySelector('[role=dialog] button').click()");
 await until("!!document.querySelector('.wsd-document-preview-thumbnail button')","thumbnail still under live lease");
 await evaluate("document.querySelector('.wsd-document-preview-thumbnail button').click()");
 await until(callCount("close")+"===1 && !document.body.innerText.includes('fixture-only')","clear ends lease and clears bytes");
 await click();
 await until(callCount("open")+"===2 && "+state+".serial===2","explicit retry obtains new id");
 await until(state+".calls.filter(x=>x.cmd==='workspace_file_preview'&&x.request?.action==='open')[0].request.id!=="+state+".calls.filter(x=>x.cmd==='workspace_file_preview'&&x.request?.action==='open')[1].request.id","no reused reference");
 await evaluate(state+".invalidate();"+state+".confirm()");
 await until("!"+hasDialog+" && "+callCount("close")+"===2 && !document.body.innerText.includes('fixture-only')","revocation fences late Ready");
 await click();
 await until(callCount("open")+"===3","third explicit open");
 await evaluate(state+".switchView();"+state+".confirm()");
 await until("!"+hasDialog+" && !document.querySelector("+JSON.stringify(card)+") && !document.body.innerText.includes('fixture-only')","view change clears and fences late Ready");
 await navigate("?format=csv");
 await until("!!document.querySelector("+JSON.stringify(card)+") && "+callCount("open")+"===0","CSV mounted without read");
 await click();await until(callCount("open")+"===1","CSV explicit confirmation");
 await evaluate(state+".confirm()");
 await until(hasDialog+" && document.querySelector('table td').textContent==='=1+1' && document.querySelector('table').rows.length===2","CSV cells rendered as text");
 await evaluate("document.querySelector('[role=dialog] button').click()");
 await until("!!document.querySelector('.wsd-document-preview-thumbnail')","CSV approved thumbnail visible");
 await evaluate(state+".invalidate()");
 await until("!document.querySelector('.wsd-document-preview-thumbnail') && !document.body.innerText.includes('fixture-only')","revocation clears approved thumbnail");
 await navigate("?source=work");
 await until("!!document.querySelector('.wsd-checked-work-summary')","completed Work reaches actual message surface");
 await evaluate("document.querySelector('.wsd-checked-work-summary').click()");
 await until("!!document.querySelector("+JSON.stringify(card)+") && "+callCount("register")+"===0","work card mounts without read");
 await click();await until(callCount("open")+"===1","work explicit preview");
 await evaluate(state+".confirm()");
 await until(hasDialog+" && document.querySelector('.wsd-document-preview-text').textContent.includes('fixture-only')","work card opens same native modal");
 await navigate("?closed=1");
 await until("document.querySelector('main') && !document.querySelector("+JSON.stringify(card)+") && "+callCount("open")+"===0","closed negotiation has no document card");
 console.log(JSON.stringify({result:"PASS",checks:results},null,2));
} finally {
 socket?.close();
 if(vite)await vite.close();
 for(const p of children.reverse())await stopOwnedBrowser(p);
 writeFileSync(join(evidence,"browser-result.json"),JSON.stringify({checks:results,profile,ports:[vitePort],children:children.map(p=>({pid:p.pid,exit:p.exitCode,signal:p.signalCode}))},null,2)+"\n",{mode:0o600});
}
