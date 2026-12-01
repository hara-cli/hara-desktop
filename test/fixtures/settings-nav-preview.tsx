// DEV-only regression fixture: real Settings; no Core, credentials or model calls.
import React from "react";
import { createRoot } from "react-dom/client";
import "../../src/App.css";
import "../../src/theme-light.css";
import "../../src/desktop-redesign.css";
import "../../src/workspace-entry.css";
import "../../src/workspace-local-dev.css";
import "../../src/workspace-theme.css";
import "../../src/workspace-states.css";
import "../../src/workspace-shell-layout.css";
import "../../src/violet-tokens.css";
import "../../src/violet-workspace.css";
import { SettingsContent, SettingsOverlay } from "../../src/WorkspaceSettings";
import { applyThemePreference } from "../../src/theme";
import { applyAppearance, loadAppearance } from "../../src/violet-appearance";
import { updateDefaults } from "../../src/workspace-updater-state";
if (!import.meta.env.DEV || !["127.0.0.1", "localhost"].includes(location.hostname)) throw new Error("Synthetic localhost development fixture only");
const query = new URLSearchParams(location.search), locale = query.get("locale") ?? "en";
const themeName = query.get("theme"), preference = themeName === "dark" || themeName === "violet" || themeName === "obsidian" ? "dark" : "light";
const connectionFixture = query.get("page") === "connections";
const missingKey = query.get("key-warning");
localStorage.clear(); localStorage.setItem("hara.locale", locale);
applyThemePreference(preference, preference === "dark");
const appearance = { ...loadAppearance(), darkTheme: themeName === "obsidian" ? "obsidian" as const : "violet" as const };
applyAppearance(appearance);
const connections = connectionFixture ? Array.from({ length: 8 }, (_, i) => ({
  id: `fixture-${i}`, label: `Example model provider ${i + 1}`, provider: "openai", baseURL: "https://models.example.invalid/v1",
  defaultModel: "example-model", keySaved: !(missingKey === "other" && i === 1 || missingKey === "current" && i === 0),
  status: "active",
})) : [];
const workspace: any = { workspaceId: "settings-nav", resourceGeneration: "g1", label: "Sample workspace", selectedAgentId: "main", agents: [{ agentId: "main", kind: "main", state: "active", identity: { displayName: "Hara" }, runtime: { id: "pi", label: "Pi", available: true } }], connections: { revision: 1, defaultConnectionId: missingKey === "current" ? null : connections[0]?.id ?? null, activeConnectionId: connections[0]?.id ?? null, connections }, runtimes: { builtIn: "pi", options: [], operations: [] }, conversation: { history: [], state: "idle", pastTaskCount: 0, usage: { modelCalls: 0 } } };
const snapshot: any = { workspaceId: workspace.workspaceId, agentId: "main", workspace, loading: false, error: "", directory: { workspaces: [{ workspaceId: workspace.workspaceId, label: workspace.label, active: true, role: "owner", kind: "personal" }] } };
const model: any = { getSnapshot: () => snapshot, subscribe: () => () => {}, supportsAgentArchive: () => false, supportsDefaultRuntime: () => false, supportsExtensions: () => false, legacyConnections: async () => [], supportsConnectionModels: () => connectionFixture, editConnection: async () => query.get("save-result") !== "unknown" };
const update: any = { phase: "latest", version: null, notes: "", downloaded: 0, total: 0, notice: false, message: "", preferences: updateDefaults(), installing: false };
const updater: any = { getSnapshot: () => update, subscribe: () => () => {} };
const theme: any = { preference, appearance, settings: { readOnly: false }, notice: "", chooseTheme: async () => true, change: async () => true, changeDetails() {}, changeAppearance() {} };
(window as any).__HARA_SETTINGS_NAV_FIXTURE__ = { synthetic: true };
createRoot(document.getElementById("root")!).render(<div className="hs hs-win hd-redesign vg-app" style={{ height: "100vh" }}><SettingsOverlay ready onClose={() => {}}><SettingsContent model={model} mainModel={model} initialPage={connectionFixture ? "connections" : "overview"} root="/synthetic" production theme={theme} updater={updater} versionInfo={null} onClose={() => {}} onCreateSkill={() => {}} /></SettingsOverlay></div>);
