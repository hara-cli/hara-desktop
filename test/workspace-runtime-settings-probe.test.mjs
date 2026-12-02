import { sharedSettingsUi } from "./support/shared-settings-ui.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { makeT } from "../src/i18n.ts";
import * as expansion from "../src/runtime-expansion.ts";
const require = createRequire(import.meta.url), React = require("react"), { renderToStaticMarkup } = require("react-dom/server");
// WorkspaceRuntimeSettings now imports the shared settings chrome (S0); give the standalone loader the real module.
const settingsChrome = { exports: {} };
{ const { build } = await import("esbuild"), { fileURLToPath } = await import("node:url");
  const out = await build({ stdin: { contents: 'export * from "./src/SettingsChrome.tsx";', resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "tsx" },
    bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], loader: { ".css": "empty" }, write: false });
  new Function("require", "module", "exports", out.outputFiles[0].text)(createRequire(import.meta.url), settingsChrome, settingsChrome.exports); }
const tick = () => new Promise(resolve => setImmediate(resolve));
const source = readFileSync(new URL("../src/WorkspaceRuntimeSettings.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
function mount(locale, initialState, foundPath = false, connectionForm) {
  const slots = [], effects = [], calls = []; let cursor = 0, dirty = false, tree;
  const hooks = {
    useId() { return `fixture-${cursor++}`; },
    useRef(value) { const index = cursor++; return slots[index] ??= { current: value }; },
    useState(initial) {
      const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], next => { const value = typeof next === "function" ? next(slots[index]) : next;
        if (!Object.is(value, slots[index])) { slots[index] = value; dirty = true; } }];
    },
    useEffect(action, deps) {
      const index = cursor++, old = slots[index];
      if (!old || deps.some((value, n) => !Object.is(value, old.deps[n]))) effects.push(() => {
        old?.cleanup?.(); slots[index] = { deps, cleanup: action() };
      });
    },
  };
  const exports = {}, t = makeT(locale);
  new Function("require", "exports", outputText)(name => ["./SettingsActionDialog", "./SettingsConnectionModelField", "./WorkspaceConnectionProbe", "./settings-device-copy", "./settings-advanced-state", "./workspace-connection-probe"].includes(name) ? sharedSettingsUi(name) : name === "react" ? { ...React, ...hooks }
    : name === "./SettingsChrome" ? settingsChrome.exports
    : name === "./runtime-expansion" ? expansion : name === "./WorkspaceRuntimeProxy" ? { WorkspaceRuntimeProxy: () => null }
    : name === "./workspace-shell-hooks" ? { useWorkspaceLocale: () => ({ t, locale }) }
    : name === "./workspace-settings-copy" ? { runtimeOperationText: (_t, state) => state } : require(name), exports);
  const model = { async detectRuntimes() { calls.push("detect"); }, async registerLocalRuntime() { calls.push("register"); } };
  const row = state => ({ runtimeId: "copilot", label: "GitHub Copilot", installed: state === "detected", registered: false,
    version: state === "detected" ? "1.0.105" : null, fingerprint: state === "detected" ? "fixture" : null,
    path: state !== "not_installed" || foundPath ? "/fixture/copilot" : null, loginSource: "host", generalAgentDriverAvailable: false, state });
  let workspace = { workspaceId: "fixture", resourceGeneration: "generation-one", runtimes: { options: [row(initialState)], operations: [] } };
  function render(state) {
    if (state) workspace = { ...workspace, runtimes: { ...workspace.runtimes, options: [row(state)] } };
    cursor = 0; dirty = false;
    tree = connectionForm ? exports.WorkspaceConnectionForm(connectionForm) : exports.default({ model, workspace });
    effects.splice(0).forEach(effect => effect()); return renderToStaticMarkup(tree);
  }
  async function flush() { for (let i = 0; i < 3; i++) { await tick(); if (dirty) render(); } return renderToStaticMarkup(tree); }
  render(); return { render, flush, calls, t, element: () => tree, dispose() { slots.forEach(value => value?.cleanup?.()); } };
}

for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
  test(`pending Copilot remains checking after the initial scan ends, then becomes registrable on its background snapshot in ${locale}`, async () => {
    const f = mount(locale, "detecting");
    try {
      let html = await f.flush(); assert.deepEqual(f.calls, ["detect"]);
      assert.ok(html.includes(f.t("ws.runtimes.checking"))); assert.equal(html.includes(f.t("ws.runtimes.missing")), false);
      assert.equal(html.includes(f.t("ws.runtimes.useLocal")), false);
      assert.equal(html.includes(f.t("ws.runtimeExpansion.manualInstall")), false);
      html = f.render("detected");
      assert.ok(html.includes("1.0.105")); assert.ok(html.includes(f.t("ws.runtimes.useLocal")));
      assert.equal(html.includes(f.t("ws.runtimes.missing")), false); assert.deepEqual(f.calls, ["detect"]);
    } finally { f.dispose(); }
  });
  test(`unconfirmed Copilot displays a retryable detection failure without an installation claim in ${locale}`, async () => {
    const f = mount(locale, "detection_failed");
    try {
      const html = await f.flush(); assert.deepEqual(f.calls, ["detect"]);
      assert.ok(html.includes(f.t("ws.runtimes.detectFailed"))); assert.equal(html.includes(f.t("ws.runtimes.missing")), false);
      assert.equal(html.includes(f.t("ws.runtimes.useLocal")), false);
      assert.equal(html.includes(f.t("ws.runtimeExpansion.manualInstall")), false);
      assert.ok(html.includes(f.t("ws.runtimes.detect")));
    } finally { f.dispose(); }
  });
}

for (const locale of ["en", "zh-Hans", "zh-Hant"]) test(`the not-installed fold says «checking» until this page's own detection finishes (${locale})`, async () => {
  const f = mount(locale, "not_installed");
  try {
    const before = f.render();
    assert.ok(before.includes(`<summary>${f.t("ws.runtimes.otherChecking")}</summary>`), "no «N not installed» verdict while detection is still running");
    assert.equal(before.includes(f.t("ws.runtimes.otherMissing", { n: 1 })), false);
    const after = await f.flush(); assert.deepEqual(f.calls, ["detect"]);
    assert.ok(after.includes(`<summary>${f.t("ws.runtimes.otherMissing", { n: 1 })}</summary>`), "the count appears once detection has completed");
  } finally { f.dispose(); }
});

test("a known binary with a contradictory missing state stays visible as an incomplete probe", async () => {
  const f = mount("zh-Hant", "not_installed", true);
  try {
    const html = await f.flush();
    assert.ok(html.includes(f.t("ws.rf.reason.detection_failed")));
    assert.doesNotMatch(html, /wsd-runtime-missing/);
    assert.equal(html.includes(f.t("ws.runtimeExpansion.manualInstall")), false);
  } finally { f.dispose(); }
});

function formElements(node, type) {
  if (!React.isValidElement(node)) return [];
  const children = React.Children.toArray(node.props.children).flatMap(child => formElements(child, type));
  return node.type === type ? [node, ...children] : children;
}

test("ordinary Enter saves without probing; only Save and check sends a probe", async () => {
  for (const intent of ["default Enter", "no submitter", "explicit check", "saved without check scope"]) {
    const calls = [];
    const existing = { id: "fixture-connection", label: "Original", status: "active", provider: "openai",
      baseURL: "https://example.invalid/v1", defaultModel: "fixture-model", keySaved: true, revision: 2, credentialGeneration: "fixture-generation" };
    const workspace = { workspaceId: "fixture", resourceGeneration: "generation-one", selectedAgentId: "agent", agents: [],
      connections: { revision: 3, defaultConnectionId: existing.id, connections: [existing] } };
    const scope = { workspaceId: workspace.workspaceId, resourceGeneration: workspace.resourceGeneration,
      selectedAgentId: workspace.selectedAgentId, connectionId: existing.id, revision: 3, connectionRevision: 2,
      credentialGeneration: existing.credentialGeneration };
    const model = {
      supportsConnectionProbe: () => true,
      async editConnection(id, input) { calls.push(["edit",id,input.label]); return true; },
      async saveConnectionForProbe(input, id) { calls.push(["save for probe",id,input.label]); return { probeScope: intent === "saved without check scope" ? null : scope }; },
      async probeConnection(target) { calls.push(["probe",target]); return { checkedAt: "2026-12-02T00:00:00Z", outcome: { kind: "available" } }; },
    };
    const fixture = mount("en", "detected", false, { model, existing, settingsModels: workspace });
    try {
      formElements(fixture.element(), "input")[0].props.onChange({ target: { value: "Edited" } });
      await fixture.flush();
      const form = fixture.element();
      const buttons = formElements(form, "button").filter(button => button.props.type === "submit");
      assert.deepEqual(buttons.map(button => [button.props.value, Boolean(button.props.disabled)]), [[undefined, false], ["check", false]]);
      // A text field's implicit submit uses the form's first submit button.
      const submitter = intent === "no submitter" ? null : {
        getAttribute: name => name === "value" ? buttons[intent === "explicit check" || intent === "saved without check scope" ? 1 : 0].props.value ?? null : null,
      };
      let prevented = false;
      form.props.onSubmit({ nativeEvent: { submitter }, preventDefault() { prevented = true; } });
      await fixture.flush();
      assert.equal(prevented, true);
      assert.deepEqual(calls, intent === "explicit check"
        ? [["save for probe", existing.id, "Edited"], ["probe", scope]]
        : intent === "saved without check scope" ? [["save for probe", existing.id, "Edited"]]
        : [["edit", existing.id, "Edited"]], intent);
      if (intent === "saved without check scope") assert.match(await fixture.flush(), /These saved settings haven’t been tested/);
    } finally { fixture.dispose(); }
  }
});
