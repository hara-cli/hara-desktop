#!/usr/bin/env node
// Opt-in closed G3 packaging entrance. Never launches a production build by itself:
// the existing protected signer supplies the command after its normal release guards.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync,
  openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertUnsignedMachO, checkUnsigned, previewContext, verifyPackagedHelpers } from "./preview-signing-state.mjs";
const root=realpathSync(fileURLToPath(new URL("..",import.meta.url)));
const source=join(root,"src-tauri/native/workspace-preview");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const hashPath=path=>sha(readFileSync(path));
const exactHex=(x,n)=>typeof x==="string"&&x.length===n&&/^[a-f0-9]+$/u.test(x);
const FEATURES="workspace-preview-md,workspace-preview-csv,workspace-preview-distribution-a";
const names=["supervisor","worker"];
function run(cmd,args,options={}){
  const r=spawnSync(cmd,args,{stdio:"inherit",timeout:120000,...options});
  assert(!r.error&&!r.signal&&r.status===0,"preview preparation/verification command failed");
  return r;
}
function privateFile(path,bytes,mode=0o400){
  const fd=openSync(path,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,mode);
  try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
}
function canonicalDir(path){
  const p=realpathSync(path),st=lstatSync(p);
  assert(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o7777)===0o700,"private build dir required");
  return p;
}
function archFor(target){
  assert(["aarch64-apple-darwin","x86_64-apple-darwin"].includes(target));
  return target.startsWith("aarch64")?"arm64":"x86_64";
}
export function prepareDistribution({directory,target,desktop,core,releaseBase,buildId=randomBytes(16).toString("hex")}){
  assert(process.platform==="darwin"&&exactHex(desktop,40)&&exactHex(core,40)&&exactHex(buildId,32));
  const dir=canonicalDir(directory),arch=archFor(target);
  const app=join(resolve(root,releaseBase),"bundle/macos/Hara.app");
  assert(app.startsWith(root+"/src-tauri/target/"),"unexpected release output");
  const input=join(dir,"inputs"),state=join(dir,"state");
  mkdirSync(input,{mode:0o700});mkdirSync(state,{mode:0o700});
  run("/usr/bin/shasum",["-a","256","-c","CORE-SHA256SUMS"],{cwd:source,stdio:"ignore"});
  const parser=join(input,"parser.a"),verifyTool=join(input,"verify-signed-helper");
  // Thin target outputs are genuinely unsigned, including on arm64 where ld
  // otherwise creates an ad-hoc signature automatically.
  run("rustc",["--edition=2024","--crate-type=staticlib","-C","opt-level=2","-C","panic=abort","-C","strip=debuginfo",
    "--target",target,join(source,"preview.rs"),"-o",parser]);
  const cflags=["-std=c11","-D_DARWIN_C_SOURCE","-mmacosx-version-min=13.3","-Wall","-Wextra","-Werror","-O2"];
  run("/usr/bin/clang",[...cflags,join(source,"distribution-verify.c"),"-framework","Security","-framework","CoreFoundation","-o",verifyTool]);
  chmodSync(verifyTool,0o755);
  const paths={},hashes={};
  for(const role of names){
    const binary=join(input,`hara-preview-${role}-${target}`);
    const args=[...cflags,"-arch",arch,"-Wl,-no_adhoc_codesign",join(source,role+".c")];
    if(role==="worker")args.push(parser);
    else args.push("-DHARA_PREVIEW_DISTRIBUTION_A",
      `-DHARA_PREVIEW_SUPERVISOR_IDENTIFIER="com.nanhara.hara.preview.supervisor.${buildId}"`,
      `-DHARA_PREVIEW_WORKER_IDENTIFIER="com.nanhara.hara.preview.worker.${buildId}"`,
      "-framework","Security","-framework","CoreFoundation");
    run("/usr/bin/clang",[...args,"-o",binary]);
    chmodSync(binary,0o755);
    const bytes=readFileSync(binary);assertUnsignedMachO(bytes,arch);
    paths[role]=binary;hashes[role]=sha(bytes);
  }
  const config=JSON.parse(readFileSync(join(root,"src-tauri/tauri.conf.json"),"utf8"));
  assert.deepEqual(config.bundle.externalBin,["binaries/hara","binaries/herdr"]);
  const overlay=join(dir,"tauri-overlay.json");
  privateFile(overlay,JSON.stringify({bundle:{externalBin:[...config.bundle.externalBin,...names.map(r=>join(input,"hara-preview-"+r))]}})+"\n");
  const env={
    HARA_PREVIEW_SIGN_BUILD_ID:buildId,HARA_PREVIEW_SIGN_APP:app,HARA_PREVIEW_SIGN_ARCH:arch,
    HARA_PREVIEW_SIGN_ENTITLEMENTS:realpathSync(join(root,"src-tauri",config.bundle.macOS.entitlements)),
    HARA_PREVIEW_SIGN_SUPERVISOR_SHA256:hashes.supervisor,HARA_PREVIEW_SIGN_WORKER_SHA256:hashes.worker,
    HARA_PREVIEW_SIGN_STATE_DIR:state,HARA_PREVIEW_SIGN_VERIFY_TOOL:verifyTool,HARA_PREVIEW_SIGN_VERIFY_SHA256:hashPath(verifyTool),
    HARA_PREVIEW_UNSIGNED_SUPERVISOR:paths.supervisor,HARA_PREVIEW_UNSIGNED_WORKER:paths.worker,
  };
  previewContext(env);
  const bytes=JSON.stringify({schema:1,desktop,core,target,env,overlay,overlaySha:hashPath(overlay)})+"\n";
  privateFile(join(dir,"context.json"),bytes);
  return sha(bytes);
}
function readPinnedContext(directory,expected){
  assert(exactHex(expected,64));
  const dir=canonicalDir(directory),path=join(dir,"context.json");
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  let bytes;
  try{
    const before=fstatSync(fd),afterPath=lstatSync(path);
    assert(before.isFile()&&before.nlink===1&&before.uid===process.getuid()&&(before.mode&0o7777)===0o400
      &&before.size<=32768&&before.ino===afterPath.ino&&before.dev===afterPath.dev);
    bytes=readFileSync(fd);
    const after=fstatSync(fd);
    assert(before.size===after.size&&before.mtimeMs===after.mtimeMs&&before.ctimeMs===after.ctimeMs);
  }finally{closeSync(fd);}
  assert.equal(sha(bytes),expected,"build context digest drift");
  const data=JSON.parse(bytes);
  assert.equal(bytes.toString("utf8"),JSON.stringify(data)+"\n");
  assert(data.schema===1&&exactHex(data.desktop,40)&&exactHex(data.core,40));
  const ctx=previewContext(data.env);
  assert.equal(ctx.arch,archFor(data.target));assert.equal(ctx.state,join(dir,"state"));
  assert.equal(data.overlay,join(dir,"tauri-overlay.json"));
  assert.equal(hashPath(data.overlay),data.overlaySha);
  for(const role of names){
    const path=data.env["HARA_PREVIEW_UNSIGNED_"+role.toUpperCase()];
    assert.equal(path,join(dir,"inputs",`hara-preview-${role}-${data.target}`));
    const x=checkUnsigned(path,ctx.arch,ctx.hashes[role],[0o755]);closeSync(x.fd);
  }
  assert.equal(hashPath(ctx.tool),ctx.toolSha);
  return {data,ctx};
}
export function loadDistribution(directory,expected){return readPinnedContext(directory,expected).data;}
function requireRunDone(ctx,expected){
  const path=join(ctx.state,"run.done.json");
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const st=fstatSync(fd),named=lstatSync(path);
    assert(st.isFile()&&st.nlink===1&&st.uid===process.getuid()&&(st.mode&0o7777)===0o600
      &&st.size<512&&st.dev===named.dev&&st.ino===named.ino,"completed one-shot build required");
    assert.equal(readFileSync(fd,"utf8"),JSON.stringify({contextSha:expected})+"\n");
    const after=fstatSync(fd);
    assert(st.size===after.size&&st.ctimeMs===after.ctimeMs&&st.mtimeMs===after.mtimeMs
      &&lstatSync(path).ino===st.ino,"completed build receipt drift");
  }finally{closeSync(fd);}
}
function execute(directory,expected,command,args,build){
  const {data,ctx}=readPinnedContext(directory,expected);
  const env={...process.env,...data.env};
  if(build){
    // Unique context, one attempt. Even a failed or outcome-unknown child
    // leaves the intent; the protected shell must not retry preview builds.
    privateFile(join(ctx.state,"run.intent.json"),JSON.stringify({contextSha:expected})+"\n",0o600);
    args=[...args,"--config",data.overlay,"--features",FEATURES];
  }else requireRunDone(ctx,expected);
  const result=spawnSync(command,args,{env,stdio:"inherit"});
  if(result.error||result.signal||result.status!==0)return result.status||1;
  if(build){
    readPinnedContext(directory,expected);
    verifyPackagedHelpers(ctx,ctx.app);
    privateFile(join(ctx.state,"run.done.json"),JSON.stringify({contextSha:expected})+"\n",0o600);
  }
  return 0;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const [action,dir,a,b,c,d,...rest]=process.argv.slice(2);
    if(action==="prepare")console.log(prepareDistribution({directory:dir,target:a,desktop:b,core:c,releaseBase:d}));
    else if(action==="run"||action==="exec"){
      assert(b==="--"&&c);
      process.exitCode=execute(dir,a,c,d?[d,...rest]:[],action==="run");
    }else if(action==="verify-app"){
      assert(!b);
      const {ctx}=readPinnedContext(dir,a);requireRunDone(ctx,a);verifyPackagedHelpers(ctx,ctx.app);
    }else throw new Error("unknown preview distribution action");
  }catch(e){console.error("preview distribution build HOLD: "+e.message);process.exitCode=1;}
}
