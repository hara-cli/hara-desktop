// Private, synthetic mock argv replay: no signing identity/keychain access.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync,
  rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { explicitKeychainArgs, invokeDedicatedCodesign } from "../scripts/codesign-explicit-keychain.mjs";
const identity = "Developer ID Application: Wuxi Nanhara Technologies Co., Ltd. (4GMBSXJ67T)";
const keychain = "/private/fixture/signing.keychain-db";
const id = "0123456789abcdef".repeat(2);
const roles = ["supervisor", "worker"];
const fixedPrefix = ["--force", "-s", identity, "--options", "runtime"];
const binaryNames = roles.map(role => "hara-preview-" + role);
function withFixture(fn) {
  const dir=mkdtempSync(join(realpathSync(tmpdir()), "hp3-sign-"));
  try {
    const app=join(dir,"Hara.app"), mac=join(app,"Contents/MacOS");
    mkdirSync(mac,{recursive:true});
    const targets=binaryNames.map(name=>join(mac,name));
    for(const path of targets){writeFileSync(path,"synthetic only",{mode:0o555});chmodSync(path,0o555);}
    const entitlements=join(dir,"entitlements.plist");writeFileSync(entitlements,"fixture",{mode:0o600});
    const ctx={HARA_CODESIGN_KEYCHAIN:keychain,HARA_PREVIEW_SIGN_BUILD_ID:id,HARA_PREVIEW_SIGN_APP:app,
      HARA_PREVIEW_SIGN_ARCH:"arm64",HARA_PREVIEW_SIGN_ENTITLEMENTS:entitlements};
    const argv=target=>[...fixedPrefix,"--entitlements",entitlements,target];
    const replay=(args,env=ctx,architecture=()=> "arm64",result={status:0})=>{
      const calls=[];
      let code,error;
      try {code=invokeDedicatedCodesign(args,env,(command,argv,opts)=>{
        calls.push({command,argv,opts});return result;
      },architecture);}catch(e){error=e;}
      return {calls,code,error};
    };
    const reject=(args,env=ctx,arch)=>{const r=replay(args,env,arch);assert.ok(r.error);assert.deepEqual(r.calls,[]);};
    fn({dir,app,mac,targets,entitlements,ctx,argv,replay,reject});
  } finally {rmSync(dir,{recursive:true,force:true});}
}
test("exact Tauri inner helper argv: only entitlement deletion and role/build-id insertion",()=>withFixture(f=>{
  for(let i=0;i<2;i++){
    const r=f.replay(f.argv(f.targets[i]));
    assert.equal(r.code,0);
    assert.deepEqual(r.calls,[{command:"/usr/bin/codesign",argv:["--keychain",keychain,...fixedPrefix,
      "--identifier","com.nanhara.hara.preview."+roles[i]+"."+id,f.targets[i]],opts:{stdio:"inherit"}}]);
  }
}));
test("original ordinary sidecars, app, notary ZIP and display/verify argv remain byte exact",()=>withFixture(f=>{
  const cases=[...["hara","herdr","hara-desktop"].map(n=>f.argv(join(f.mac,n))),f.argv(f.app),
    ["--force","-s",identity,join(f.dir,"Hara.zip")],
    ["--verify","--deep","--strict",f.app],["-d","--verbose=4",f.app]];
  for(const args of cases){
    const old=explicitKeychainArgs(args,keychain);
    for(const env of [f.ctx,{HARA_CODESIGN_KEYCHAIN:keychain}]){
      const r=f.replay(args,env);assert.equal(r.code,0);
      assert.deepEqual(r.calls[0].argv,old);
      assert.deepEqual(Buffer.from(JSON.stringify(r.calls[0].argv)),Buffer.from(JSON.stringify(old)));
    }
  }
}));
test("missing or partial context, invalid build ID, wrong target architecture and entitlement path reject",()=>withFixture(f=>{
  const args=f.argv(f.targets[0]);
  f.reject(args,{HARA_CODESIGN_KEYCHAIN:keychain});
  for(const ctx of [{...f.ctx,HARA_PREVIEW_SIGN_ARCH:undefined},{...f.ctx,HARA_PREVIEW_SIGN_BUILD_ID:"old"},
    {...f.ctx,HARA_PREVIEW_SIGN_APP:join(f.dir,"Other.app")},{...f.ctx,HARA_PREVIEW_SIGN_ENTITLEMENTS:"/wrong/path"}])
    f.reject(args,ctx);
  f.reject(args,f.ctx,()=> "x86_64");
  f.reject(args,f.ctx,()=> "arm64 x86_64");
}));
test("wrong place, relative, symlink, different-name hard link and writable target reject",()=>withFixture(f=>{
  const wrong=join(f.dir,binaryNames[0]);writeFileSync(wrong,"synthetic",{mode:0o555});
  f.reject(f.argv(wrong));f.reject(f.argv("./"+binaryNames[0]));
  const alias=join(f.dir,"alias");symlinkSync(f.targets[0],alias);
  f.reject(f.argv(alias));
  const hard=join(f.dir,"hard");linkSync(f.targets[0],hard);
  f.reject(f.argv(hard));f.reject(f.argv(f.targets[0]));
}));
test("mode exact 0555 and both targets must be regular, same architecture",()=>withFixture(f=>{
  for(const mode of [0o755,0o500,0o777,0o1555]){
    chmodSync(f.targets[1],mode);f.reject(f.argv(f.targets[0]));
  }
}));
test("unapproved sign options and multi-target commands never invoke mock",()=>withFixture(f=>{
  const target=f.targets[0];
  for(const option of [["--deep"],["--identifier","old"],["--preserve-metadata=entitlements"],
    ["--timestamp=none"],["--keychain","other"],["--entitlements",f.entitlements],["--sign","-"]])
    f.reject([...f.argv(target).slice(0,-1),...option,target]);
  f.reject([...f.argv(target),f.targets[1]]);
  f.reject(["--force","-s",identity,"--entitlements",f.entitlements,target]);
  f.reject([...fixedPrefix,target]);
  f.reject(["--force","-s","-",...f.argv(target).slice(3)]);
  f.reject([...f.argv(f.app).slice(0,-1),"--deep",f.app]);
}));
test("signing error and signal never fall back or retry",()=>withFixture(f=>{
  for(const [result,expected] of [[{status:17},17],[{status:0,signal:"SIGTERM"},1],[{error:new Error("fixture")},1]]){
    const r=f.replay(f.argv(f.targets[0]),f.ctx,()=> "arm64",result);
    assert.equal(r.code,expected);assert.equal(r.calls.length,1);
  }
}));
