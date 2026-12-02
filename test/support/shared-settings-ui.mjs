import * as connectionProbe from "../../src/workspace-connection-probe.ts";
import * as advancedState from "../../src/settings-advanced-state.ts";
import * as settingsDeviceCopy from "../../src/settings-device-copy.ts";
import { buildSync } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Standalone controller harnesses transpile a screen without bundling its imports. Load the
// actual shared UI dependencies here; keep their controller mocks and permission assertions.
// Native dialog visibility and focus are exercised by the browser interaction regression.
const modules = new Map();
export function sharedSettingsUi(name) {
  if (name === "./settings-advanced-state") return advancedState;
  if (name === "./settings-device-copy") return settingsDeviceCopy;
  if (name === "./workspace-connection-probe") return connectionProbe;
  if (!["./SettingsActionDialog", "./SettingsChrome", "./SettingsConnectionModelField", "./WorkspaceConnectionProbe"].includes(name)) throw new Error("Unknown shared settings UI module");
  if (!modules.has(name)) {
    const url = new URL(`../../src/${name.slice(2)}.tsx`, import.meta.url);
    const output = buildSync({ entryPoints: [fileURLToPath(url)], bundle: true, platform: "node", format: "cjs", jsx: "automatic", external: ["react"], loader: { ".css": "empty", ".svg": "dataurl" }, write: false });
    const module = { exports: {} };
    new Function("require", "module", "exports", output.outputFiles[0].text)(createRequire(url), module, module.exports);
    modules.set(name, module.exports);
  }
  return modules.get(name);
}
