import test from "node:test";
import assert from "node:assert/strict";
import {AvatarImageError,MAX_AGENT_AVATAR_INPUT_BYTES,avatarImageMime,avatarImageDimensions,squareAvatarCrop,prepareAgentAvatar} from "../src/agent-avatar-image.ts";
import {MAX_AGENT_AVATAR_BYTES} from "../src/agent-visual.ts";
test("avatar input accepts actual PNG/JPEG signatures rather than filename or claimed MIME",()=>{
 assert.equal(avatarImageMime(Uint8Array.from([137,80,78,71,13,10,26,10])),"image/png");assert.equal(avatarImageMime(Uint8Array.from([255,216,255,0])),"image/jpeg");
 for(const text of ["GIF89a","<svg>","not an image",""])assert.equal(avatarImageMime(new TextEncoder().encode(text)),null);
});
test("square cropping keeps the centre without stretching and bounds decode dimensions",()=>{
 assert.deepEqual(squareAvatarCrop(400,200),{x:100,y:0,side:200,output:200});assert.deepEqual(squareAvatarCrop(200,400),{x:0,y:100,side:200,output:200});assert.deepEqual(squareAvatarCrop(512,512),{x:0,y:0,side:512,output:256});
 for(const pair of [[0,1],[1,0],[9000,1],[8192,8192],[2.5,10]])assert.throws(()=>squareAvatarCrop(...pair),error=>error instanceof AvatarImageError&&error.code==='dimensions');
});
test("oversized, malformed and cancelled selections never reach a browser decoder",async()=>{
 let reads=0;await assert.rejects(prepareAgentAvatar({size:MAX_AGENT_AVATAR_INPUT_BYTES+1,arrayBuffer:async()=>{reads++;return new ArrayBuffer(0)}}),error=>error.code==='inputTooLarge');assert.equal(reads,0);
 await assert.rejects(prepareAgentAvatar({size:1,arrayBuffer:async()=>new ArrayBuffer(MAX_AGENT_AVATAR_INPUT_BYTES+1)}),error=>error.code==='inputTooLarge');
 await assert.rejects(prepareAgentAvatar({size:4,arrayBuffer:async()=>new TextEncoder().encode('nope').buffer}),error=>error.code==='format');
 const cancelled=new AbortController();cancelled.abort();await assert.rejects(prepareAgentAvatar({size:1,arrayBuffer:async()=>{reads++;return new ArrayBuffer(1)}},cancelled.signal),error=>error.name==='AbortError');assert.equal(reads,0);
 let release;const delayed=new AbortController(),pending=prepareAgentAvatar({size:8,arrayBuffer:()=>new Promise(resolve=>release=resolve)},delayed.signal);delayed.abort();release(Uint8Array.from([137,80,78,71,13,10,26,10]).buffer);await assert.rejects(pending,error=>error.name==='AbortError');
});

function pngHeader(width, height) {
 const bytes=new Uint8Array(33);bytes.set([137,80,78,71,13,10,26,10]);const view=new DataView(bytes.buffer);view.setUint32(8,13);bytes.set([73,72,68,82],12);view.setUint32(16,width);view.setUint32(20,height);return bytes;
}
function jpegHeader(marker=0xc0,width=400,height=200) {
 const bytes=Uint8Array.from([0xff,0xd8,0xff,marker,0,17,8,0,0,0,0,3,1,0x11,0,2,0x11,0,3,0x11,0]);const view=new DataView(bytes.buffer);view.setUint16(7,height);view.setUint16(9,width);return bytes;
}
test("avatar preflight reads PNG and baseline/progressive JPEG dimensions across bounded APP segments",()=>{
 assert.deepEqual(avatarImageDimensions(pngHeader(400,200)),{width:400,height:200});
 assert.deepEqual(avatarImageDimensions(jpegHeader()),{width:400,height:200});
 const progressive=jpegHeader(0xc2,64,96), withMetadata=Uint8Array.from([0xff,0xd8,0xff,0xe1,0,6,69,120,105,102,...progressive.subarray(2)]);
 assert.deepEqual(avatarImageDimensions(withMetadata),{width:64,height:96});
 for(const bytes of [pngHeader(8192,4096),pngHeader(0,40),jpegHeader(0xc0,9000,9000)])assert.throws(()=>avatarImageDimensions(bytes),error=>error.code==='dimensions');
});
test("oversized declared dimensions are rejected before constructing Image, even below the byte limit",async()=>{
 const prior=Object.getOwnPropertyDescriptor(globalThis,'Image');let decoders=0;
 Object.defineProperty(globalThis,'Image',{configurable:true,value:class{constructor(){decoders++;throw new Error('Decoder must not receive oversized input')}}});
 try {
  for(const bytes of [pngHeader(9000,9000),jpegHeader(0xc2,9000,9000)]){assert.ok(bytes.length<MAX_AGENT_AVATAR_BYTES);
   await assert.rejects(prepareAgentAvatar({size:bytes.length,arrayBuffer:async()=>bytes.buffer}),error=>error instanceof AvatarImageError&&error.code==='dimensions');
  }
  assert.equal(decoders,0);
 } finally {if(prior)Object.defineProperty(globalThis,'Image',prior);else delete globalThis.Image;}
});
test("truncated PNG/JPEG frame headers and invalid segment lengths fail with typed errors",()=>{
 for(const original of [pngHeader(64,64),jpegHeader()])for(let length=0;length<original.length;length++)assert.throws(()=>avatarImageDimensions(original.subarray(0,length)),error=>error instanceof AvatarImageError);
 const badPng=pngHeader(64,64);badPng[12]=0;assert.throws(()=>avatarImageDimensions(badPng),error=>error.code==='decode');
 for(const bytes of [Uint8Array.from([255,216,255,225,0,1]),Uint8Array.from([255,216,255,225,0,20,0]),Uint8Array.from([255,216,255,218,0,2]),Uint8Array.from([255,216,255,192,0,8,8,0,64,0,64,3])])assert.throws(()=>avatarImageDimensions(bytes),error=>error.code==='decode');
});

function stubAvatarBrowser(t, encode, load = true) {
  const outputs = [], draws = [], revoked = [];
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (...args) => draws.push(args.slice(1)) }),
    toDataURL(mime, quality) { outputs.push({ mime, quality, size: this.width }); return encode(mime, quality, this.width); } };
  class ImageFixture {
    naturalWidth = 400;
    naturalHeight = 200;
    set src(value) { if (value && load) queueMicrotask(() => this.onload?.()); }
  }
  t.mock.method(URL, "createObjectURL", blob => {
    assert.ok(blob.size > MAX_AGENT_AVATAR_BYTES && blob.size <= MAX_AGENT_AVATAR_INPUT_BYTES);
    return "blob:synthetic-avatar-source";
  });
  t.mock.method(URL, "revokeObjectURL", url => revoked.push(url));
  const originals = new Map(["document", "Image"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(globalThis, "Image", { configurable: true, value: ImageFixture });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
  t.after(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { outputs, draws, revoked };
}

function largeAvatar(header, size = 2 * 1024 * 1024) {
  const bytes = new Uint8Array(size);
  bytes.set(header);
  return { size: bytes.length, arrayBuffer: async () => bytes.buffer };
}
function encoded(mime, size) { return "data:" + mime + ";base64," + Buffer.alloc(size).toString("base64"); }

test("a PNG above 128 KiB reaches the centre crop and retries at a smaller size before storage", async t => {
  const f = stubAvatarBrowser(t, (mime, _quality, size) => encoded(mime, size === 200 ? MAX_AGENT_AVATAR_BYTES + 1 : MAX_AGENT_AVATAR_BYTES));
  const result = await prepareAgentAvatar(largeAvatar(pngHeader(400, 200)));
  assert.equal(Buffer.from(result.split(",")[1], "base64").length, MAX_AGENT_AVATAR_BYTES);
  assert.deepEqual(f.outputs, [{ mime: "image/png", quality: undefined, size: 200 }, { mime: "image/png", quality: undefined, size: 192 }]);
  assert.deepEqual(f.draws[0], [100, 0, 200, 200, 0, 0, 200, 200]);
  assert.deepEqual(f.revoked, ["blob:synthetic-avatar-source"]);
});

test("an allowed JPEG tries lower quality before shrinking and maintains the 128 KiB store guard", async t => {
  const f = stubAvatarBrowser(t, (mime, quality) => encoded(mime, quality > 0.65 ? MAX_AGENT_AVATAR_BYTES + 1 : 9_000));
  const result = await prepareAgentAvatar(largeAvatar(jpegHeader(), MAX_AGENT_AVATAR_INPUT_BYTES));
  assert.match(result, /^data:image\/jpeg;base64,/);
  assert.equal(Buffer.from(result.split(",")[1], "base64").length, 9_000);
  assert.deepEqual(f.outputs.map(row => [row.quality, row.size]), [[0.9, 200], [0.8, 200], [0.65, 200]]);
  assert.deepEqual(f.revoked, ["blob:synthetic-avatar-source"]);
});

test("oversized encoded results are refused and the temporary URL is disposed", async t => {
  const f = stubAvatarBrowser(t, mime => encoded(mime, MAX_AGENT_AVATAR_BYTES + 1));
  await assert.rejects(prepareAgentAvatar(largeAvatar(pngHeader(400, 200))), error => error.code === "tooLarge");
  assert.deepEqual(f.revoked, ["blob:synthetic-avatar-source"]);
});

test("cancelling after decoder setup revokes the input URL without encoding", async t => {
  const f = stubAvatarBrowser(t, () => { throw new Error("unreachable encoder"); }, false);
  const cancel = new AbortController();
  const pending = prepareAgentAvatar(largeAvatar(pngHeader(400, 200)), cancel.signal);
  await Promise.resolve();
  cancel.abort();
  await assert.rejects(pending, error => error.name === "AbortError");
  assert.equal(f.outputs.length, 0);
  assert.deepEqual(f.revoked, ["blob:synthetic-avatar-source"]);
});
