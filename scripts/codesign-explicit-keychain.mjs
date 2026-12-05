// Tauri invokes `codesign` via PATH. Select the existing dedicated keychain explicitly;
// never repair the user's search list, default keychain, ACL or partition configuration.
import assert from "node:assert/strict";
import { posix } from "node:path";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { previewContext, helperPath, prepareHelperSign, finishHelperSign,
  beforeOuterSign, afterOuterSign, verifySignedNative } from "./preview-signing-state.mjs";
const IDENTITY = "Developer ID Application: Wuxi Nanhara Technologies Co., Ltd. (4GMBSXJ67T)";
export function explicitKeychainArgs(args, keychain) {
  const signIndexes = args.flatMap((arg, index) => arg === "-s" || arg === "--sign" ? [index] : []);
  if (!signIndexes.length && !args.some(arg => arg.startsWith("--sign=") || /^-s.+/.test(arg))) return [...args];
  assert.equal(signIndexes.length, 1, "Dedicated signing requires one explicit signing identity");
  assert.equal(args[signIndexes[0] + 1], IDENTITY, "Unexpected signing identity; no ad-hoc fallback");
  // This is a macOS codesign target path, including when tested on another host.
  assert(typeof keychain === "string" && posix.isAbsolute(keychain) && posix.normalize(keychain) === keychain
    && !/[\r\n\0]/.test(keychain), "Dedicated keychain must be an absolute normalized path");
  assert(!args.some(arg => arg === "--keychain" || arg.startsWith("--keychain=")), "Conflicting keychain selection");
  return ["--keychain", keychain, ...args];
}

// Build-only signing context; never used by the application runtime.
const ROLES = new Map([
  ["hara-preview-supervisor", "supervisor"],
  ["hara-preview-worker", "worker"],
]);
// The approved Tauri 2.11.4 Keychain::sign argv is a single literal target,
// optional shared entitlement path. Refuse unexpected shapes rather than
// accepting generic codesign options that could preserve old entitlements.
export function previewSigningArgs(args, env) {
  const original = explicitKeychainArgs(args, env.HARA_CODESIGN_KEYCHAIN);
  if (original.length === args.length) return original; // non-signing uses original behavior
  const named = args.filter(arg => ROLES.has(posix.basename(arg)));
  const context = previewContext(env);
  const target = args.at(-1);
  if (!context && named.length === 0) return original;
  assert(context, "Preview helper signing requires frozen build context");
  const paths = [...ROLES.values()].map(role => helperPath(context.app,role));
  // Never deep-sign in a preview distribution build. A later outer seal
  // must not re-sign the independently signed inner helpers.
  assert(!args.some(arg => arg === "--deep" || arg.startsWith("--deep=")), "Recursive preview signing forbidden");
  // Only touch the approved Tauri single-target invocation. For the original
  // main, sidecar, app and ZIP/DMG calls, preserve the old argv byte-for-byte.
  const signShape = args[0] === "--force" && args[1] === "-s" && args[2] === IDENTITY;
  let i = 3;
  if (args[i] === "--options" && args[i+1] === "runtime") i += 2;
  const hardened = i === 5;
  let entitlementArg;
  if (args[i] === "--entitlements") { entitlementArg = args[i+1]; i += 2; }
  assert(signShape && i === args.length - 1 && target && !target.startsWith("-"),
    "Unreviewed preview-build signing argv");
  // Detect even a differently named link to a known helper. None of those
  // aliases is eligible; the exact staged path is the only transformation.
  let resolved;
  try { resolved = realpathSync(target); } catch { /* exact helper checks fail below */ }
  let sameInode = false;
  if (resolved) {
    const actual = statSync(resolved);
    for (const path of paths) {
      try {
        const helper = lstatSync(path);
        sameInode ||= actual.dev === helper.dev && actual.ino === helper.ino;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  const alias = paths.includes(resolved) || sameInode;
  if (!named.length && !alias && !paths.includes(target)) {
    assert(resolved!==context.app||target===context.app,"outer app alias");
    return original;
  }
  assert(named.length === 1 && target === named[0] && paths.includes(target),
    "Unexpected preview helper location or ambiguous target");
  assert(hardened && entitlementArg !== undefined, "Unexpected preview helper signing flags");
  assert.equal(realpathSync(posix.resolve(entitlementArg)), context.entitlements, "Unapproved shared entitlement path");
  assert.equal(realpathSync(context.entitlements), context.entitlements, "Noncanonical shared entitlement path");
  assert.equal(realpathSync(context.app), context.app, "Noncanonical staging bundle");
  // Both helper digests and exact permissions are enforced at invoke boundary.
  const role = ROLES.get(posix.basename(target));
  const rewritten = [...args.slice(0,5), "--identifier", `com.nanhara.hara.preview.${role}.${context.id}`, target];
  return explicitKeychainArgs(rewritten, env.HARA_CODESIGN_KEYCHAIN);
}

// One invocation only; the test harness replaces the executable boundary, not
// the argv transformation. The actual CLI always uses the absolute system path.
export function invokeDedicatedCodesign(args, env, invoke = spawnSync, verify = verifySignedNative) {
  const prepared = previewSigningArgs(args, env);
  const signing = prepared.length !== args.length || prepared.some((v,i)=>v!==args[i]);
  const context = signing ? previewContext(env) : null;
  const target = args.at(-1);
  const role = context && [...ROLES.values()].find(r=>helperPath(context.app,r)===target);
  const outer = context && target===context.app;
  if(role)prepareHelperSign(context,role,verify);
  if(outer)beforeOuterSign(context,verify);
  const result = invoke("/usr/bin/codesign", prepared, { stdio: "inherit" });
  const status = result.error || result.signal ? 1 : result.status ?? 1;
  if(status!==0)return status; // no fallback, retry or completion receipt
  if(role)finishHelperSign(context,role,verify);
  if(outer)afterOuterSign(context,verify);
  return 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = invokeDedicatedCodesign(process.argv.slice(2), process.env);
  } catch { console.error("Dedicated codesign invocation rejected; no keychain settings were changed"); process.exitCode = 1; }
}
