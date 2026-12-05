// Release-only admission, before producing a sidecar. Non-release trial builds
// intentionally do not use this entry point and retain their original feature gates.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const SOURCE = "src/workspace/file-preview-contract.ts";
const CLOSED = "export const ADVERTISED_PREVIEW_FORMATS: readonly PreviewFormat[] = Object.freeze([]);";
const FORBIDDEN = new Set(["workspace-file-links-p2", "workspace-preview-local-b"]);
const utf8 = bytes => new TextDecoder("utf-8", { fatal: true }).decode(bytes).replaceAll("\r\n", "\n");

export function assertClosedPreviewSource(text) {
  const source = ts.createSourceFile(SOURCE, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  assert(source.parseDiagnostics.length === 0, "invalid Core preview contract syntax");
  const declarations = source.statements.flatMap(statement =>
    ts.isVariableStatement(statement) && statement.declarationList.declarations.some(decl =>
      ts.isIdentifier(decl.name) && decl.name.text === "ADVERTISED_PREVIEW_FORMATS") ? [statement] : []);
  // The canonical reviewed declaration must be actual code, not a matching
  // comment/quoted string. Other shapes need an explicitly reviewed release gate.
  assert(declarations.length === 1 && declarations[0].getText(source) === CLOSED,
    "formal Core preview formats must be the canonical frozen empty list");
}

export function assertNoTrialConfiguredFeatures(config) {
  const features = config?.build?.features;
  if (features === undefined || features === null) return;
  assert(Array.isArray(features) && features.every(value => typeof value === "string" && value.length > 0),
    "invalid Tauri build feature configuration");
  for (const feature of features) {
    // The actual Cargo build.rs separately checks the effective feature set,
    // including defaults, aliases, overlays and command-line activation.
    assert(!feature.split(/[\s,/:]+/u).some(name => FORBIDDEN.has(name)),
      "trial-only feature in formal Tauri configuration");
  }
}

export function checkFormalPreviewCore(corePath, expected, deskPath = fileURLToPath(new URL("../", import.meta.url))) {
  assert(typeof expected === "string" && /^[a-f0-9]{40}$/u.test(expected), "expected full Core commit");
  const core = realpathSync.native(corePath);
  const git = (...args) => execFileSync("git", ["-C", core, ...args], { maxBuffer: 2 * 1024 * 1024 });
  assert.equal(realpathSync.native(utf8(git("rev-parse", "--show-toplevel")).trim()), core, "Core root mismatch");
  assert.equal(utf8(git("rev-parse", "HEAD")).trim(), expected, "Core checkout SHA mismatch");
  const row = utf8(git("ls-tree", expected, "--", SOURCE)).trim();
  assert(/^100644 blob [a-f0-9]{40}\t/u.test(row) && row.slice(row.indexOf("\t")+1) === SOURCE,
    "missing/non-regular tracked Core preview contract");
  const path = join(core, ...SOURCE.split("/"));
  assert(lstatSync(path).isFile() && realpathSync.native(path) === path, "non-regular Core preview contract");
  const committed = utf8(git("cat-file", "blob", expected + ":" + SOURCE));
  const checkedOut = utf8(readFileSync(path));
  assert.equal(checkedOut, committed, "Core preview contract differs from pinned Git bytes");
  assertClosedPreviewSource(committed);
  assertNoTrialConfiguredFeatures(JSON.parse(readFileSync(join(deskPath, "src-tauri", "tauri.conf.json"), "utf8")));
  assert.equal(utf8(git("rev-parse", "HEAD")).trim(), expected, "Core checkout moved during formal preview gate");
  console.log("formal preview closed: Core " + expected + " / no trial features in base config");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert(process.argv.length === 4, "usage: check-formal-preview-core.mjs CORE_DIR CORE_SHA");
    checkFormalPreviewCore(process.argv[2], process.argv[3]);
  } catch (error) {
    console.error("formal preview gate: " + error.message);
    process.exitCode = 1;
  }
}
