// Closed G3 distribution build only. No renderer inputs, no private keys.
// State files are one-shot receipts under a private, per-build directory.
import assert from "node:assert/strict";
import { constants, closeSync, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync,
  readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { spawnSync } from "node:child_process";

export const roles = ["supervisor","worker"];
const keys = ["HARA_PREVIEW_SIGN_BUILD_ID","HARA_PREVIEW_SIGN_APP","HARA_PREVIEW_SIGN_ARCH",
  "HARA_PREVIEW_SIGN_ENTITLEMENTS","HARA_PREVIEW_SIGN_SUPERVISOR_SHA256","HARA_PREVIEW_SIGN_WORKER_SHA256",
  "HARA_PREVIEW_SIGN_STATE_DIR","HARA_PREVIEW_SIGN_VERIFY_TOOL","HARA_PREVIEW_SIGN_VERIFY_SHA256"];
const hex64 = x => typeof x === "string" && /^[a-f0-9]{64}$/u.test(x);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const absolute = p => typeof p === "string" && posix.isAbsolute(p) && posix.normalize(p)===p && !/[\0\r\n]/u.test(p);
const same = (a,b,fields) => fields.every(k=>a[k]===b[k]);
const stable = ["dev","ino","size","uid","nlink","mode","mtimeNs","ctimeNs"];
const afterMode = stable.filter(k=>k!=="mode"&&k!=="ctimeNs");
const max = 8*1024*1024;
const mode = st => Number(st.mode & 0o7777n);
const stat = path => lstatSync(path,{bigint:true});

export function previewContext(env) {
  if(keys.every(k=>env[k]===undefined)) return null;
  const [id,app,arch,entitlements,supervisor,worker,state,tool,toolSha]=keys.map(k=>env[k]);
  assert(/^[a-f0-9]{32}$/u.test(id??"") && absolute(app) && posix.basename(app)==="Hara.app");
  assert(["arm64","x86_64"].includes(arch) && absolute(entitlements));
  assert(hex64(supervisor)&&hex64(worker)&&hex64(toolSha)&&absolute(state)&&absolute(tool));
  assert.equal(realpathSync(state),state);
  const st=stat(state);
  assert(st.isDirectory()&&st.uid===BigInt(process.getuid())&&mode(st)===0o700);
  return {id,app,arch,entitlements,hashes:{supervisor,worker},state,tool,toolSha};
}
export const helperPath=(app,role)=>posix.join(app,"Contents/MacOS","hara-preview-"+role);
export const roleIdentifier=(ctx,role)=>"com.nanhara.hara.preview."+role+"."+ctx.id;
export const requirement=(ctx,role)=>`anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "4GMBSXJ67T" and identifier "${roleIdentifier(ctx,role)}"`;

function openExact(path, modes, limit=max) {
  assert(absolute(path)&&realpathSync(path)===path,"noncanonical private file");
  const before=stat(path);
  assert(before.isFile()&&before.nlink===1n&&before.uid===BigInt(process.getuid())&&modes.includes(mode(before))
    &&before.size>0n&&before.size<=BigInt(limit),"unexpected file identity/mode/size");
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    assert(same(before,fstatSync(fd,{bigint:true}),stable),"file swapped before open");
    const bytes=readFileSync(fd);
    assert(BigInt(bytes.length)===before.size&&same(before,fstatSync(fd,{bigint:true}),stable)
      &&same(before,stat(path),stable),"file changed while reading");
    return {path,fd,before,bytes,sha:digest(bytes)};
  } catch(e){closeSync(fd);throw e;}
}
function checkUnchanged(x,fields=stable){
  const now=fstatSync(x.fd,{bigint:true});
  assert(same(x.before,now,fields)&&same(now,stat(x.path),stable),"file identity drift");
  return now;
}
// Thin 64-bit executable. Inspect actual load commands: an LC_CODE_SIGNATURE
// (including an empty/invalid blob) is forbidden, not just codesign exit text.
function assertMachO(bytes,arch,signed) {
  assert(bytes.length>=32&&bytes.readUInt32LE(0)===0xfeedfacf,"not thin Mach-O");
  assert.equal(bytes.readUInt32LE(4),arch==="arm64"?0x100000c:0x1000007);
  assert.equal(bytes.readUInt32LE(12),2,"not MH_EXECUTE");
  const n=bytes.readUInt32LE(16),len=bytes.readUInt32LE(20),end=32+len;
  assert(n>0&&n<=4096&&end<=bytes.length);
  let p=32, signatures=0;
  for(let i=0;i<n;i++){
    assert(p+8<=end);
    const cmd=bytes.readUInt32LE(p),size=bytes.readUInt32LE(p+4);
    assert(size>=8&&size%8===0&&p+size<=end);
    if(cmd===0x1d){
      signatures++;
      assert(signed&&size===16,"existing Mach-O signature forbidden");
      const offset=bytes.readUInt32LE(p+8),length=bytes.readUInt32LE(p+12);
      assert(offset>=end&&length>0&&offset+length<=bytes.length,"invalid signature range");
    }
    p+=size;
  }
  assert.equal(p,end,"inconsistent Mach-O load commands");
  assert.equal(signatures,signed?1:0);
}
export const assertUnsignedMachO=(bytes,arch)=>assertMachO(bytes,arch,false);
export function checkUnsigned(path,arch,expected,modes=[0o755,0o555]){
  const x=openExact(path,modes);
  try {assertUnsignedMachO(x.bytes,arch);assert.equal(x.sha,expected,"unsigned digest mismatch");return x;}
  catch(e){closeSync(x.fd);throw e;}
}
function put(ctx,name,value){
  const path=posix.join(ctx.state,name+".json");
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try {writeFileSync(fd,JSON.stringify(value)+"\n");fsyncSync(fd);}
  finally{closeSync(fd);}
}
function get(ctx,name){
  const path=posix.join(ctx.state,name+".json");
  let x;
  try{x=openExact(path,[0o600],65536);}
  catch(e){if(e.code==="ENOENT")return null;throw e;}
  try {
    const value=JSON.parse(x.bytes.toString("utf8"));
    assert.equal(x.bytes.toString("utf8"),JSON.stringify(value)+"\n","noncanonical receipt");
    return value;
  }finally{closeSync(x.fd);}
}
const binding=ctx=>({id:ctx.id,app:ctx.app,arch:ctx.arch,entitlements:ctx.entitlements,hashes:ctx.hashes,state:ctx.state,tool:ctx.tool,toolSha:ctx.toolSha});
function checked(ctx,name){
  const r=get(ctx,name);
  if(r)assert.deepEqual(r.binding,binding(ctx),"receipt belongs to different build");
  return r;
}
const record=(ctx,extra={})=>({binding:binding(ctx),...extra});
function resultOk(r){return !r.error&&!r.signal&&r.status===0;}
// Actual signature verification uses the pinned native Security.framework
// tool and an explicit strict requirement, not grep of display output.
export function verifySignedNative(ctx,role,path){
  const tool=openExact(ctx.tool,[0o755]);
  try{
    assert.equal(tool.sha,ctx.toolSha,"native verifier changed");
    const r=spawnSync(ctx.tool,[path,roleIdentifier(ctx,role)],{encoding:"utf8",timeout:10000});
    assert(resultOk(r),"native signed identity unconfirmed");
    const cdhash=r.stdout.trim();
    assert(/^[a-f0-9]{40}$/u.test(cdhash));
    const req=spawnSync("/usr/bin/codesign",["--verify","--strict","-R",requirement(ctx,role),path],{stdio:"ignore",timeout:10000});
    assert(resultOk(req),"explicit Developer ID requirement failed");
    checkUnchanged(tool);
    return cdhash;
  }finally{closeSync(tool.fd);}
}
function signedReceipt(ctx,role,path,verify){
  const x=openExact(path,[0o555]);
  try{
    assertMachO(x.bytes,ctx.arch,true);
    const cdhash=verify(ctx,role,path);
    assert(/^[a-f0-9]{40}$/u.test(cdhash));
    checkUnchanged(x);
    return {sha256:x.sha,cdhash};
  }finally{closeSync(x.fd);}
}
function checkDone(ctx,role,app,verify){
  const prior=checked(ctx,role+".done");
  assert(prior,"missing successful helper sign receipt");
  const now=signedReceipt(ctx,role,helperPath(app,role),verify);
  assert.deepEqual(now,prior.signed,"signed helper changed after signing");
  return now;
}
export function prepareHelperSign(ctx,role,verify=verifySignedNative){
  assert(roles.includes(role));
  assert(!checked(ctx,role+".intent")&&!checked(ctx,role+".done"),"helper already attempted");
  const prepared=checked(ctx,"prepared");
  if(!prepared){
    assert(!checked(ctx,"prepare.intent"),"incomplete preparation; no retry");
    const opened=[];
    try{
      // Both validate before either chmod, including the actual unsigned digest.
      for(const r of roles)opened.push(checkUnsigned(helperPath(ctx.app,r),ctx.arch,ctx.hashes[r]));
      put(ctx,"prepare.intent",record(ctx));
      for(const x of opened){checkUnchanged(x);fchmodSync(x.fd,0o555);}
      for(const x of opened){
        const after=checkUnchanged(x,afterMode);
        assert.equal(mode(after),0o555);
        // Re-read and verify after the only permitted metadata change.
        const check=checkUnsigned(x.path,ctx.arch,x.sha,[0o555]);
        try{assert(same(after,check.before,stable));}finally{closeSync(check.fd);}
      }
      put(ctx,"prepared",record(ctx));
    }finally{for(const x of opened)closeSync(x.fd);}
  }
  // Second invocation: the first helper now has signed bytes, not an unsigned digest.
  for(const r of roles){
    if(r!==role&&checked(ctx,r+".intent"))checkDone(ctx,r,ctx.app,verify);
    else {
      assert(!checked(ctx,r+".done"),"unbound done receipt");
      const x=checkUnsigned(helperPath(ctx.app,r),ctx.arch,ctx.hashes[r],[0o555]);closeSync(x.fd);
    }
  }
  put(ctx,role+".intent",record(ctx));
}
export function finishHelperSign(ctx,role,verify=verifySignedNative){
  assert(checked(ctx,role+".intent")&&!checked(ctx,role+".done"));
  put(ctx,role+".done",record(ctx,{signed:signedReceipt(ctx,role,helperPath(ctx.app,role),verify)}));
}
export function beforeOuterSign(ctx,verify=verifySignedNative){
  assert(!checked(ctx,"outer.intent")&&!checked(ctx,"outer.done"),"outer already attempted");
  for(const role of roles)checkDone(ctx,role,ctx.app,verify);
  put(ctx,"outer.intent",record(ctx));
}
export function afterOuterSign(ctx,verify=verifySignedNative){
  assert(checked(ctx,"outer.intent")&&!checked(ctx,"outer.done"));
  for(const role of roles)checkDone(ctx,role,ctx.app,verify);
  put(ctx,"outer.done",record(ctx));
}
export function verifyPackagedHelpers(ctx,app,verify=verifySignedNative){
  assert(checked(ctx,"outer.done"),"outer verification missing");
  for(const role of roles)checkDone(ctx,role,app,verify);
}
