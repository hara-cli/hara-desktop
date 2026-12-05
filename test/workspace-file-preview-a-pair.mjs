// Explicit closed pairing fixture: exact Core private registry, not a production RPC/feature.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {readFileSync, realpathSync} from "node:fs";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {parsePreviewRef, parsePreviewReady, visiblePreviewText, previewCsvCopy} from "../src/workspace-file-preview.ts";
const core = realpathSync(process.argv[2]), deps = realpathSync(process.argv[3]);
assert.equal(execFileSync("/usr/bin/git",["-C",core,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),"030a36cc6d4faaf5b72121c986a7499f1fb2f263");
assert.equal(execFileSync("/usr/bin/git",["-C",core,"status","--porcelain"],{encoding:"utf8"}).trim(),"");
assert.equal(deps,"/Volumes/Jeff2TEXTEND1/work/codex-runs-mini/hara-core-130-forward-20261124/source/node_modules");
const raw=readFileSync(join(core,"package-lock.json"));let checked=0;
for(const [name,value] of Object.entries(JSON.parse(raw).packages)) {
 if(!name.startsWith("node_modules/")||value.optional) continue;
 assert.equal(JSON.parse(readFileSync(join(deps,name.slice("node_modules/".length),"package.json"))).version,value.version,name); checked++;
}
assert.equal(checked,286);
const {FILE_PREVIEW_CAPABILITY, ADVERTISED_PREVIEW_FORMATS, negotiatedPreviewFormats, decodePreviewOutput, projectPreviewRef}=await import(pathToFileURL(join(core,"dist/workspace/file-preview-contract.js")));
const {WorkspaceFilePreviewTickets}=await import(pathToFileURL(join(core,"dist/workspace/file-preview-tickets.js")));
const scope={clientId:"socket-1",nativeBindingId:"binding-1",instanceId:"instance-1",workspaceId:"workspace-1",generation:"generation-1",viewEpoch:7,agentId:"agent-1",agentEpoch:1,sessionId:"session-1",grantId:"grant-1",grantRevision:3,messageDigest:"a".repeat(64)};
const source={kind:"saved-message",historyIndex:7,start:4,digest:scope.messageDigest};
const data={md:{kind:"md",presentation:"plain",complete:true,text:"synthetic \u202e text"},csv:{kind:"csv",rows:[[{kind:"text",display:"=1+1"}]],shownRows:1,shownColumns:1,totalRows:1,moreRows:false,moreColumns:false}};
let count=0;
for(const format of ["md","csv"]){
 let now=0, authorized=true;
 const registry=new WorkspaceFilePreviewTickets(()=>now);
 const target={root:"/synthetic-root",components:[`sample.${format}`],format,exactNativeNames:true,witness:{actualPath:`/synthetic-root/sample.${format}`,volumeId:"87654321-0000-0000-0000-000000000001",rootDevice:"42",rootInode:"123",leafDevice:"42",leafInode:"456",directoryChainSha256:"b".repeat(64),size:20,modifiedNs:"1741012345123456789",changedNs:"1741012345123456789"}};
 const card={name:`sample.${format}`,bytes:20};
 const reference=registry.reference(scope,source,target,()=>{assert.ok(authorized);return true;});
 assert.deepEqual(ADVERTISED_PREVIEW_FORMATS,[]);
 assert.equal(projectPreviewRef(card,reference,negotiatedPreviewFormats([FILE_PREVIEW_CAPABILITY],[format],true)),card);
 assert.deepEqual(parsePreviewRef(projectPreviewRef(card,reference, [format]).preview),reference);
 const {previewId,ticketId}=registry.issue(reference.referenceId,scope);
 registry.open(previewId,ticketId,scope,target.witness,true);
 const payload=decodePreviewOutput(Buffer.from(JSON.stringify(data[format])),format);
 registry.confirm(previewId,ticketId,scope,target.witness,true);
 const ready=parsePreviewReady({state:"ready",previewId,content:payload},format);assert.ok(ready);
 assert.equal(parsePreviewReady({state:"ready",previewId,content:payload},format==="md"?"csv":"md"),null);
 if(format==="md") assert.equal(visiblePreviewText(ready.content.text),"synthetic \\u202e text");
 else assert.equal(previewCsvCopy(ready.content.rows),`"'=1+1"`);
 now=1000; assert.equal(registry.check(previewId,scope,target.witness,true),true);
 authorized=false; registry.invalidate();assert.throws(()=>registry.check(previewId,scope,target.witness,true));
 count++;
}
console.log(JSON.stringify({status:"passed",core:"030a36cc6d4faaf5b72121c986a7499f1fb2f263",cases:count,productionAdvertised:ADVERTISED_PREVIEW_FORMATS,dependencyPath:deps,dependencyVersionsMatched:checked,pi:JSON.parse(readFileSync(join(deps,"@earendil-works/pi-ai/package.json"))).version,lockSha256:createHash("sha256").update(raw).digest("hex"),scope:"closed Core registry + Desk DTO/copy parser, not production transport"}));
