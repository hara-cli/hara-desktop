import { settingsTranslator } from "../src/settings-device-copy.ts";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { WorkspaceUpdater, updateDefaults } from "../src/workspace-updater-state.ts";
import { localeFromSystem, makeT } from "../src/i18n.ts";
const require = createRequire(import.meta.url), root = fileURLToPath(new URL("../", import.meta.url));
const bundle = await build({ stdin: { contents: 'export {SettingsContent} from "./src/WorkspaceSettings.tsx"; export {WorkspaceSoftwareUpdate} from "./src/WorkspaceSoftwareUpdate.tsx";', resolveDir: root, loader: "tsx" },
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], loader: { ".css": "empty", ".svg": "dataurl" }, write: false });
const module = { exports: {} }; new Function("require", "module", "exports", bundle.outputFiles[0].text)(require, module, module.exports);
const { createElement } = require("react"), { renderToStaticMarkup } = require("react-dom/server");
const render = (name, props) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: key => key === "hara.locale" ? "zh-Hans" : null } });
  try { return renderToStaticMarkup(createElement(module.exports[name], props)); }
  finally { if (before) Object.defineProperty(globalThis, "localStorage", before); else delete globalThis.localStorage; }
};
const snapshot = id => ({ workspaceId: id, resourceGeneration: "generation-" + id, label: id, selectedAgentId: "main", syntheticOnly: false, executionMode: "workspace",
  agents: [{ agentId: "main", kind: "main", state: "active", identity: { displayName: "Hara" }, runtime: { id: "pi", label: "Pi", available: true } }],
  connections: { revision: 1, defaultConnectionId: null, connections: [] }, approvals: [], conversation: { history: [], state: "idle", usage: { modelCalls: 0 }, runUsage: { modelCalls: 0 } } });
function controller() { return new WorkspaceUpdater({ load: async () => updateDefaults(), save: async () => {}, check: async () => null, activity: async () => ({ running: 0 }), prepare: async () => ({ release: async () => {} }), restart: async () => {}, error: () => "Fixture error" }); }
const info = { desktop: "1.0.0", engine: "1.0.0", channel: "candidate", arch: "aarch64" };
function settings(page, kind = "personal") {
  const workspace = snapshot("A"), value = { workspaceId: "A", workspace, directory: { workspaces: [{ workspaceId: "A", label: "A", role: "owner", active: true, kind }] }, error: "" };
  const model = { getSnapshot: () => value, subscribe: () => () => {} };
  return render("SettingsContent", { model, mainModel: model, initialPage: page, root: "/private/fixture", production: true, updater: controller(), versionInfo: info, onClose() {}, onCreateSkill() {},
    theme: { preference: "system", settings: { readOnly: false }, notice: "", change() {}, changeDetails() {} } });
}
test("settings left rail has two scopes, an accessible close action and no drawer/template or unapproved browser settings", () => {
  const html = settings("overview");
  for (const value of ['aria-label="设置导航"', 'aria-current="page"', 'aria-haspopup="menu"', 'aria-label="关闭设置"', "仅本空间", "所有空间", "连接", "引擎", "定时任务", "技能", "外观与语言", "软件更新"]) assert.equal(html.includes(value), true, value);
  assert.equal(/wsd-settings|模板|浏览器扩展|>成员<|WORKSPACE LAB/.test(html), false);
  // Jeff 2026-11-11 (settings IA audit): «Members» is unreleased, so team workspaces show no entry either.
  assert.equal(settings("overview", "team").includes(">成员<"), false);
});
test("workspace and device page scope chips are distinct; appearance preserves the approved three-language switch", () => {
  assert.equal(settings("general").includes("仅本空间"), true);
  const appearance = settings("appearance"); assert.equal(appearance.includes(settingsTranslator(makeT("zh-Hans"))("ws.settings.device")+" · 所有空间"), true); assert.equal(appearance.includes('aria-label="语言"'), true);
  // Jeff 2026-11-08 revision: this release offers English and Simplified only. Traditional
  // ships as beta in the locale JSON (contract test covers it) but stays out of the picker.
  for (const locale of ["en", "zh-Hans"]) assert.ok(appearance.includes(`value="${locale}"`), locale);
  assert.equal(appearance.includes('value="zh-Hant"'), false, "beta zh-Hant must not be offered yet");
  assert.ok(appearance.includes("跟随系统"));
});
test("the unreleased preview row is hidden; version details (for bug reports) sit under Advanced with only safe build metadata", () => {
  const html = settings("updates");
  // Jeff 2026-11-11 (settings IA audit): «Receive previews» is unreleased, so it has no entry.
  assert.equal(html.includes("接收预览版"), false);
  const fold = html.slice(html.indexOf('data-settings-advanced="updates"'));
  assert.ok(fold.includes("版本详情（反馈问题时用）"));
  for (const value of ["Desktop", "引擎", "candidate", "aarch64", "复制版本信息", "1.0.0"]) assert.equal(fold.includes(value), true, value);
  assert.equal(/API Key|agent|Codex|Claude|OpenCode/.test(html), false);
});
test("settings-only model uses a separate view selection route, with no catalog selection or automatic mutation", async () => {
  const calls = [], rpc = { async request(method, params) { calls.push({ method, params }); return method === "workspace.list" ? { revision: 4, executionMode: "workspace", syntheticOnly: false, workspaces: ["A", "B"].map(workspaceId => ({ workspaceId, active: true })) } : snapshot(params.workspaceId); } };
  const model = new WorkspaceDevModel(rpc, () => "fixture", false, "workspace", true); await model.selectWorkspace("B");
  assert.equal(model.getSnapshot().workspaceId, "B"); assert.equal(calls.some(call => call.method === "workspace.select"), false); assert.equal(calls.filter(call => call.method === "workspace.settings.select").length, 1);
});
test("system locales retain all three approved language variants", () => {
  assert.equal(localeFromSystem("zh"), "zh-Hans"); assert.equal(makeT(localeFromSystem("zh"))("cancel"), "取消"); assert.equal(localeFromSystem("en-US"), "en"); assert.equal(localeFromSystem("zh-TW"), "zh-Hant");
});
test("unsaved edits require confirmation before scope/page/return; passwords never populate saved forms", () => {
  const source = readFileSync(new URL("../src/WorkspaceSettings.tsx", import.meta.url), "utf8"), form = readFileSync(new URL("../src/WorkspaceRuntimeSettings.tsx", import.meta.url), "utf8");
  assert.equal(source.includes("window.confirm"), false, "Native settings cannot rely on optional WebView host dialogs");
  assert.equal(source.includes('role="alertdialog" aria-modal="true"'), true); assert.equal(source.includes('t("ws.settings.discard.title")'), true);
  for (const kind of ["page", "scope", "close", "skill"]) assert.equal(source.includes(`requestLeave({ kind: "${kind}"`), true, kind);
  assert.equal(source.includes("onDirty={leaveGuard.setDirty}"), true); assert.equal(source.includes("leaveGuard.confirm()"), true);
  assert.equal(source.includes('event.key === "Escape"'), true); assert.equal(source.includes('event.key === "Tab"'), true);
  assert.equal(source.includes("inert={Boolean(decision)}"), true);
  assert.equal(form.includes('[apiKey, setKey] = useState("")'), true); assert.equal(form.includes('autoComplete="new-password"'), true);
});

test("settings navigation uses the selected surface and weight without a leading bar", () => {
  const overlay = readFileSync(new URL("../src/violet-workspace.css", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../src/workspace-settings.css", import.meta.url), "utf8");
  assert.match(overlay, /\.wss-overlay \.wss-nav nav>button\[aria-current="page"\]\{[^}]*background:var\(--hara-bg-selected\)/);
  assert.match(settings, /\.wss-nav nav>button\[aria-current="page"\]\{[^}]*font-weight:650/);
  assert.doesNotMatch(overlay, /(?:\.wss-nav|\.vg-product-nav)[^{}]*\[aria-current="page"\]\s*::?before\b/);
});
