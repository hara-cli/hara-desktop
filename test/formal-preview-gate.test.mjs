import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertClosedPreviewSource, assertNoTrialConfiguredFeatures, checkFormalPreviewCore } from "../scripts/check-formal-preview-core.mjs";

const DECL = "export const ADVERTISED_PREVIEW_FORMATS: readonly PreviewFormat[] = Object.freeze([]);";
const SOURCE = "src/workspace/file-preview-contract.ts";

test("closed formal source must contain the actual single reviewed declaration, not comments or an open CB", () => {
  assert.doesNotThrow(() => assertClosedPreviewSource(DECL + "\n"));
  for (const invalid of [
    DECL.replace("[]);", '["md","csv"]);'),
    DECL.replace("Object.freeze([])", "[]"),
    "// " + DECL,
    "/*\n" + DECL + "\n*/",
    "const bait = " + JSON.stringify(DECL) + ";",
    DECL + "\n" + DECL,
    DECL + "\nexport const x = ;",
    DECL.replace("export const", "let"),
  ]) assert.throws(() => assertClosedPreviewSource(invalid), /formal Core preview formats|invalid Core preview contract syntax/);
});

test("formal base config refuses explicit P2 and local-b features, retaining distinct distribution-a", () => {
  for (const config of [{}, { build: { features: [] } }, { build: { features: null } },
    { build: { features: ["workspace-preview-md", "workspace-preview-csv", "workspace-preview-distribution-a"] } }])
    assert.doesNotThrow(() => assertNoTrialConfiguredFeatures(config));
  for (const features of [
    ["workspace-file-links-p2"], ["workspace-preview-local-b"], ["hara-desktop/workspace-file-links-p2"],
    ["workspace-preview-md,workspace-preview-local-b"], "workspace-file-links-p2", [123],
  ]) assert.throws(() => assertNoTrialConfiguredFeatures({ build: { features } }), /trial-only feature|invalid Tauri/);
});

test("real local Git checkout must be the pinned closed Core source; CB, drift, missing source and config are rejected", t => {
  const root = mkdtempSync(join(tmpdir(), "hara-formal-preview-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const core = join(root, "core"), desk = join(root, "desk");
  mkdirSync(join(core, "src/workspace"), { recursive: true });
  mkdirSync(join(desk, "src-tauri"), { recursive: true });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid" };
  const git = (...args) => execFileSync("git", ["-C", core, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet"); git("config", "core.autocrlf", "false");
  const contract = join(core, ...SOURCE.split("/")), config = join(desk, "src-tauri/tauri.conf.json");
  writeFileSync(config, "{}");
  writeFileSync(contract, DECL + "\n"); git("add", SOURCE); git("commit", "--quiet", "-m", "closed");
  const closed = git("rev-parse", "HEAD");
  assert.doesNotThrow(() => checkFormalPreviewCore(core, closed, desk));
  assert.throws(() => checkFormalPreviewCore(core, "f".repeat(40), desk), /checkout SHA mismatch/);
  writeFileSync(contract, DECL.replace("[]);", '["md","csv"]);') + "\n");
  assert.throws(() => checkFormalPreviewCore(core, closed, desk), /differs from pinned Git bytes/);
  git("add", SOURCE); git("commit", "--quiet", "-m", "CB trial only");
  const cb = git("rev-parse", "HEAD");
  assert.throws(() => checkFormalPreviewCore(core, cb, desk), /must be the canonical frozen empty list/);
  git("checkout", "--quiet", "--detach", closed);
  writeFileSync(config, '{"build":{"features":["workspace-file-links-p2"]}}');
  assert.throws(() => checkFormalPreviewCore(core, closed, desk), /trial-only feature/);
  writeFileSync(config, "{}");
  rmSync(contract);
  assert.throws(() => checkFormalPreviewCore(core, closed, desk));
  git("add", "-u"); git("commit", "--quiet", "-m", "missing");
  assert.throws(() => checkFormalPreviewCore(core, git("rev-parse", "HEAD"), desk), /missing\/non-regular tracked/);
});

test("formal callers pin the marker at the workflow/build boundary and gate every exact Core before build", () => {
  const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
  for (const file of [".github/workflows/build.yml", ".github/workflows/prepackage.yml"]) {
    const workflow = read(file);
    assert.match(workflow, /^env:\n[^\n]*\n  HARA_FORMAL_PREVIEW_CLOSED: "1"$/m);
    assert.match(workflow, /git -C "\$CLI_DIR" checkout --quiet --detach "\$CLI_SHA"\n          node scripts\/check-formal-preview-core\.mjs "\$CLI_DIR" "\$CLI_SHA"$/m);
    assert.match(workflow, /npm ci\n          node "\$GITHUB_WORKSPACE\/scripts\/check-formal-preview-core\.mjs" "\$CLI_DIR" "\$CLI_SHA"\n          npm run build/);
  }
  const refresh = read("scripts/refresh-sidecar.sh");
  assert.match(refresh, /node "\$DESKTOP_ROOT\/scripts\/check-formal-preview-core\.mjs" "\$BUILD_CLI" "\$TAG_COMMIT"$/m);
  assert.match(refresh, /node "\$DESKTOP_ROOT\/scripts\/check-formal-preview-core\.mjs" "\$BUILD_CLI" "\$SOURCE_COMMIT"\n    npm run build/);
  assert.match(read("scripts/build-mac-signed.sh"), /^export HARA_FORMAL_PREVIEW_CLOSED=1$/m);
  const rust = read("src-tauri/build.rs");
  assert.match(rust, /cargo:rerun-if-env-changed=HARA_FORMAL_PREVIEW_CLOSED/);
  assert.match(rust, /formal_preview_gate::check\(\s*std::env::var_os\("HARA_FORMAL_PREVIEW_CLOSED"\)\.as_deref\(\),\s*std::env::var_os\("CARGO_FEATURE_WORKSPACE_FILE_LINKS_P2"\)\.is_some\(\),\s*local,\s*std::env::var_os\("CARGO_ENCODED_RUSTFLAGS"\)\.as_deref\(\),\s*std::env::var_os\("RUSTFLAGS"\)\.as_deref\(\),\s*\)\s*\.expect\("formal preview gate"\)/);
  assert.match(rust, /let local = std::env::var_os\("CARGO_FEATURE_WORKSPACE_PREVIEW_LOCAL_B"\)\.is_some\(\);/);
  assert(rust.indexOf("formal_preview_gate::check") < rust.indexOf("if preview {"));
});
