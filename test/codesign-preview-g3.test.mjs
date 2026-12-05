// Synthetic mock argv/state replay: no signing identity or keychain access.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, writeFileSync, existsSync, lstatSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { explicitKeychainArgs, invokeDedicatedCodesign } from "../scripts/codesign-explicit-keychain.mjs";
import { previewContext, verifyPackagedHelpers } from "../scripts/preview-signing-state.mjs";
const identity="Developer ID Application: Wuxi Nanhara Technologies Co., Ltd. (4GMBSXJ67T)";
const keychain="/private/fixture/signing.keychain-db";
const id="0123456789abcdef".repeat(2), roles=["supervisor","worker"];
const fixedPrefix=["--force","-s",identity,"--options","runtime"];
const binaryNames=roles.map(role=>"hara-preview-"+role);
const sha=x=>createHash("sha256").update(x).digest("hex");
// Bounded mock Mach-O shape. Never executed; actual clang outputs tested separately.
export function fakeMachO({signed=false,arch="arm64",discriminator=1}={}){
 const b=Buffer.alloc(signed?64:48,0);
 b.writeUInt32LE(0xfeedfacf,0);b.writeUInt32LE(arch==="arm64"?0x100000c:0x1000007,4);
 b.writeUInt32LE(2,12);b.writeUInt32LE(signed?2:1,16);b.writeUInt32LE(signed?24:8,20);
 b.writeUInt32LE(2,32);b.writeUInt32LE(8,36);
 if(signed){b.writeUInt32LE(0x1d,40);b.writeUInt32LE(16,44);b.writeUInt32LE(56,48);b.writeUInt32LE(8,52);}
 b[b.length-1]=discriminator;return b;
}
function withFixture(fn){
 const dir=mkdtempSync(join(realpathSync(tmpdir()),"hp3-sign-"));
 try{
  const app=join(dir,"Hara.app"),mac=join(app,"Contents/MacOS"),state=join(dir,"state");
  mkdirSync(mac,{recursive:true});mkdirSync(state,{mode:0o700});
  const targets=binaryNames.map(name=>join(mac,name));
  for(let i=0;i<2;i++){writeFileSync(targets[i],fakeMachO({discriminator:i+1}));chmodSync(targets[i],0o755);}
  const entitlements=join(dir,"entitlements.plist");writeFileSync(entitlements,"fixture",{mode:0o600});
  const tool=join(dir,"verifier");writeFileSync(tool,"fixture",{mode:0o700});chmodSync(tool,0o755);
  const env={HARA_CODESIGN_KEYCHAIN:keychain,HARA_PREVIEW_SIGN_BUILD_ID:id,HARA_PREVIEW_SIGN_APP:app,
   HARA_PREVIEW_SIGN_ARCH:"arm64",HARA_PREVIEW_SIGN_ENTITLEMENTS:entitlements,
   HARA_PREVIEW_SIGN_SUPERVISOR_SHA256:sha(readFileSync(targets[0])),HARA_PREVIEW_SIGN_WORKER_SHA256:sha(readFileSync(targets[1])),
   HARA_PREVIEW_SIGN_STATE_DIR:state,HARA_PREVIEW_SIGN_VERIFY_TOOL:tool,HARA_PREVIEW_SIGN_VERIFY_SHA256:sha(readFileSync(tool))};
  const argv=target=>[...fixedPrefix,"--entitlements",entitlements,target];
  const calls=[];
  const mockSign=(cmd,args,opts)=>{
   calls.push({cmd,argv:args,opts});
   const i=targets.indexOf(args.at(-1));
   if(i>=0){
    assert(targets.every(p=>(statSync(p).mode&0o7777)===0o555));
    const temp=join(dir,"mock-signed");
    writeFileSync(temp,fakeMachO({signed:true,discriminator:i+1}),{mode:0o555});
    renameSync(temp,targets[i]);
   }
   return {status:0};
  };
  const verify=(_ctx,role,path)=>{assert.equal(basename(path),"hara-preview-"+role);return sha(readFileSync(path)).slice(0,40);};
  const replay=(args,ctx=env,invoke=mockSign,verifier=verify)=>invokeDedicatedCodesign(args,ctx,invoke,verifier);
  const reject=(args,ctx=env)=>{const before=calls.length;assert.throws(()=>replay(args,ctx));assert.equal(calls.length,before);};
  const complete=()=>{assert.equal(replay(argv(targets[0])),0);assert.equal(replay(argv(targets[1])),0);assert.equal(replay(argv(app)),0);};
  fn({dir,app,mac,state,targets,entitlements,env,argv,calls,mockSign,verify,replay,reject,complete});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
test("first signing freezes both digests and 0555, second verifies signed first, outer checks both",()=>withFixture(f=>{
 const before=f.targets.map(p=>lstatSync(p,{bigint:true}));
 f.complete();
 for(let i=0;i<2;i++){
  assert.deepEqual(f.calls[i].argv,["--keychain",keychain,...fixedPrefix,"--identifier",
   "com.nanhara.hara.preview."+roles[i]+"."+id,f.targets[i]]);
  assert.equal(statSync(f.targets[i]).mode&0o7777,0o555);
 }
 assert.deepEqual(f.calls[2].argv,explicitKeychainArgs(f.argv(f.app),keychain));
 verifyPackagedHelpers(previewContext(f.env),f.app,f.verify);
 f.reject(f.argv(f.targets[0]));
 f.reject(f.argv(f.app));
}));
test("ordinary sidecars/main/ZIP/DMG and display/verify retain exact argv",()=>withFixture(f=>{
 const input=[...["hara","herdr","hara-desktop"].map(n=>f.argv(join(f.mac,n))),
  ["--force","-s",identity,join(f.dir,"Hara.zip")],["--force","-s",identity,"--entitlements",f.entitlements,join(f.dir,"Hara.dmg")],
  ["--verify","--deep","--strict",f.app],["-d","--verbose=4",f.app]];
 for(const args of input){
  const old=explicitKeychainArgs(args,keychain);
  for(const env of [f.env,{HARA_CODESIGN_KEYCHAIN:keychain}]){
   assert.equal(f.replay(args,env),0);
   assert.deepEqual(Buffer.from(JSON.stringify(f.calls.at(-1).argv)),Buffer.from(JSON.stringify(old)));
  }
 }
}));
test("absent/partial context, wrong build ID, arch and entitlement path stop before chmod",()=>withFixture(f=>{
 const args=f.argv(f.targets[0]);f.reject(args,{HARA_CODESIGN_KEYCHAIN:keychain});
 for(const ctx of [{...f.env,HARA_PREVIEW_SIGN_ARCH:undefined},{...f.env,HARA_PREVIEW_SIGN_BUILD_ID:"old"},
  {...f.env,HARA_PREVIEW_SIGN_APP:join(f.dir,"Other.app")},{...f.env,HARA_PREVIEW_SIGN_ENTITLEMENTS:"/wrong"},
  {...f.env,HARA_PREVIEW_SIGN_ARCH:"x86_64"},{...f.env,HARA_PREVIEW_SIGN_WORKER_SHA256:undefined}])f.reject(args,ctx);
 assert(f.targets.every(p=>(statSync(p).mode&0o7777)===0o755));
}));
test("wrong place, relative, symlink and hardlink aliases reject",()=>withFixture(f=>{
 const wrong=join(f.dir,binaryNames[0]);writeFileSync(wrong,fakeMachO(),{mode:0o755});
 f.reject(f.argv(wrong));f.reject(f.argv("./"+binaryNames[0]));
 const alias=join(f.dir,"alias");symlinkSync(f.targets[0],alias);f.reject(f.argv(alias));
 const hard=join(f.dir,"hard");linkSync(f.targets[0],hard);f.reject(f.argv(hard));f.reject(f.argv(f.targets[0]));
}));
test("both unsigned exact digests, mode, thin architecture and absent signature are required",()=>withFixture(f=>{
 const args=f.argv(f.targets[0]);
 for(const mode of [0o777,0o500,0o1555]){chmodSync(f.targets[1],mode);f.reject(args);}
 chmodSync(f.targets[1],0o755);
 for(const bytes of [fakeMachO({discriminator:99}),fakeMachO({arch:"x86_64"}),fakeMachO({signed:true})]){
  writeFileSync(f.targets[1],bytes);
  f.reject(args); // even matching digest cannot admit architecture/signature mismatch when provided below
  if(bytes.readUInt32LE(4)===0x1000007||bytes.readUInt32LE(16)===2)
   f.reject(args,{...f.env,HARA_PREVIEW_SIGN_WORKER_SHA256:sha(bytes)});
  assert.equal(statSync(f.targets[0]).mode&0o7777,0o755);
 }
}));
test("unapproved sign options, multiple targets and premature outer rejected",()=>withFixture(f=>{
 const target=f.targets[0];
 for(const option of [["--deep"],["--identifier","old"],["--preserve-metadata=entitlements"],
  ["--timestamp=none"],["--keychain","other"],["--entitlements",f.entitlements],["--sign","-"]])
  f.reject([...f.argv(target).slice(0,-1),...option,target]);
 f.reject([...f.argv(target),f.targets[1]]);
 f.reject(["--force","-s","-",...f.argv(target).slice(3)]);
 f.reject([...f.argv(f.app).slice(0,-1),"--deep",f.app]);
 f.reject(f.argv(f.app));
}));
test("sign error leaves intent, subsequent sign/outer are blocked, no retry",()=>withFixture(f=>{
 let attempts=0;
 assert.equal(f.replay(f.argv(f.targets[0]),f.env,()=>{attempts++;return {status:17};}),17);
 assert.equal(attempts,1);assert(existsSync(join(f.state,"supervisor.intent.json")));
 f.reject(f.argv(f.targets[0]));f.reject(f.argv(f.targets[1]));f.reject(f.argv(f.app));
}));
test("post-sign requirement failure retains intent and rejects next helper",()=>withFixture(f=>{
 assert.throws(()=>f.replay(f.argv(f.targets[0]),f.env,f.mockSign,()=>{throw Error("fixture requirement rejected");}));
 assert(!existsSync(join(f.state,"supervisor.done.json")));
 f.reject(f.argv(f.targets[1]));f.reject(f.argv(f.app));
}));
test("changed signed helper, extra signatures or wrong mode stop post-sign/outer/artifact gates",()=>withFixture(f=>{
 f.complete();
 chmodSync(f.targets[0],0o755);
 assert.throws(()=>verifyPackagedHelpers(previewContext(f.env),f.app,f.verify));
 chmodSync(f.targets[0],0o555);
 const tmp=join(f.dir,"changed");writeFileSync(tmp,fakeMachO({signed:true,discriminator:99}),{mode:0o555});
 renameSync(tmp,f.targets[0]);
 assert.throws(()=>verifyPackagedHelpers(previewContext(f.env),f.app,f.verify));
}));

test("signed input with matching frozen digest is rejected specifically before preparation",()=>withFixture(f=>{
 const bytes=fakeMachO({signed:true,discriminator:2});
 writeFileSync(f.targets[1],bytes);
 const matching={...f.env,HARA_PREVIEW_SIGN_WORKER_SHA256:sha(bytes)};
 assert.throws(()=>f.replay(f.argv(f.targets[0]),matching),/existing Mach-O signature forbidden/);
 assert.equal(f.calls.length,0);
 assert(!existsSync(join(f.state,"prepare.intent.json")));
 assert(f.targets.every(path=>(statSync(path).mode&0o7777)===0o755));
}));
test("interrupted prepare with an existing valid intent rejects before exclusive write",()=>withFixture(f=>{
 const ctx=previewContext(f.env);
 const binding={id:ctx.id,app:ctx.app,arch:ctx.arch,entitlements:ctx.entitlements,hashes:ctx.hashes,state:ctx.state,tool:ctx.tool,toolSha:ctx.toolSha};
 const intent=join(f.state,"prepare.intent.json"), bytes=JSON.stringify({binding})+"\n";
 writeFileSync(intent,bytes,{mode:0o600,flag:"wx"});
 assert.throws(()=>f.replay(f.argv(f.targets[0])),/incomplete preparation; no retry/);
 assert.equal(readFileSync(intent,"utf8"),bytes);
 assert.equal(f.calls.length,0);
 assert(!existsSync(join(f.state,"prepared.json")));
 assert(f.targets.every(path=>(statSync(path).mode&0o7777)===0o755));
}));
