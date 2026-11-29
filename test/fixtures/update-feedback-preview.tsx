// Real updater components and controller with synthetic native metadata and update handles.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SettingsContent, type WorkspaceSettingsProps } from "../../src/WorkspaceSettings";
import type { WorkspaceDevModel } from "../../src/workspace-dev-state";
import { WorkspaceBootUpdate, WorkspaceSoftwareUpdate, WorkspaceUpdateNotice } from "../../src/WorkspaceSoftwareUpdate";
import { useDesktopUpdateMenu, useDesktopVersion } from "../../src/desktop-update-session";
import { useWorkspaceLocale } from "../../src/workspace-shell-hooks";
import { WorkspaceUpdater, updateDefaults, type UpdateHandle } from "../../src/workspace-updater-state";
import desktopPackage from "../../package.json";
import sidecarVersion from "../../src-tauri/binaries/SIDECAR_VERSION?raw";
import "../../src/App.css";
import "../../src/theme-light.css";
import "../../src/violet-tokens.css";
import "../../src/workspace-local-dev.css";
import "../../src/workspace-theme.css";
import "../../src/workspace-settings.css";
import "../../src/workspace-entry.css";

if (!import.meta.env.DEV || location.hostname !== "127.0.0.1") throw new Error("Local fixture only");

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "dark";
document.documentElement.dataset.visualTheme = params.get("theme") === "obsidian" ? "obsidian" : "violet-glass";
localStorage.setItem("hara.locale", params.get("locale") ?? "zh-Hant");

const counts = { checks: 0, downloads: 0, installs: 0, restarts: 0, closes: 0, versionReads: 0 };
let complete: ((value: UpdateHandle | null) => void) | undefined;
let rejectDownload: ((error: Error) => void) | undefined;
let reject: ((error: Error) => void) | undefined;
let version = params.get("version") ?? "ready";
let registration: { generation: number; sequence: number; enabled: boolean } | null = null;
let eligible = false;
let id = 0;
const eventHandlers = new Map<number, (event: unknown) => void>();
const eventListeners = new Map<number, number>();
const info = { desktop: desktopPackage.version, engine: sidecarVersion.trim(), channel: "stable", arch: "aarch64", entry: "workspace", publicUpdatesAllowed: true, menuGeneration: 8 };

Object.assign(window, {
  isTauri: true,
  __TAURI_INTERNALS__: {
    transformCallback(callback: (event: unknown) => void) {
      eventHandlers.set(++id, callback);
      return id;
    },
    async invoke(command: string, args: Record<string, number | boolean>) {
      if (command === "desktop_update_info") {
        counts.versionReads++;
        if (version === "failure") throw new Error("private fixture version error");
        if (version === "development") return { ...info, isolatedDevelopment: true, entry: null, publicUpdatesAllowed: false };
        return info;
      }
      if (command === "plugin:event|listen") {
        eventListeners.set(++id, Number(args.handler));
        return id;
      }
      if (command === "plugin:event|unlisten") return;
      if (command === "desktop_update_menu_ready") {
        if (!registration || Number(args.sequence) > registration.sequence) registration = {
          generation: Number(args.generation), sequence: Number(args.sequence), enabled: Boolean(args.enabled),
        };
        return;
      }
      throw new Error("Fixture refused unexpected IPC");
    },
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: {
    unregisterListener(_event: string, listener: number) {
      const cb = eventListeners.get(listener);
      if (cb !== undefined) eventHandlers.delete(cb);
      eventListeners.delete(listener);
    },
  },
});

const controller = new WorkspaceUpdater({
  check: () => {
    counts.checks++;
    return new Promise((done, fail) => { complete = done; reject = fail; });
  },
  load: async () => updateDefaults(),
  save: async () => {},
  activity: async () => ({ running: 0 }),
  prepare: async () => ({ release: async () => {} }),
  restart: async () => { counts.restarts++; },
  error: (_error, phase) => phase === "download" ? "ws.updates.signatureFailed" : "ws.updates.connectionFailed",
  now: () => Date.UTC(2026, 10, 28, 11, 32, 14),
  publicUpdatesAllowed: () => eligible,
});

function sendMenu(stale = false) {
  if (!registration?.enabled) return;
  const { generation, sequence } = registration;
  for (const listener of eventListeners.values()) eventHandlers.get(listener)?.({ payload: { generation: stale ? generation - 1 : generation, sequence } });
}

const sampleWorkspace = {
  workspaceId: "fixture", resourceGeneration: "generation-fixture", label: "Fixture", selectedAgentId: "main",
  syntheticOnly: true, executionMode: "workspace",
  agents: [{ agentId: "main", kind: "agent", state: "active", identity: { displayName: "Hara" } }],
  connections: { revision: 1, defaultConnectionId: null, connections: [] }, approvals: [],
  conversation: { history: [], state: "idle", usage: { modelCalls: 0 }, runUsage: { modelCalls: 0 } },
};
const settingsSnapshot = {
  workspaceId: "fixture", workspace: sampleWorkspace,
  directory: { workspaces: [{ workspaceId: "fixture", label: "Fixture", role: "owner", active: true, kind: "personal" }] },
};
const settingsModel = {
  getSnapshot: () => settingsSnapshot,
  subscribe: () => () => {},
  supportsExtensions: () => true,
  extensions: async () => ({
    workspaceId: "fixture", resourceGeneration: "generation-fixture", revision: 1, readOnly: false,
    sources: [{ sourceId: "test", name: "Synthetic extension", kind: "mcp", status: "approved",
      allowedTools: [], tools: [], enabled: false, assignedAgentCount: 0 }],
  }),
} as unknown as WorkspaceDevModel;
const theme = { preference: "system", settings: { readOnly: false }, notice: "", change() {}, changeDetails() {} } as WorkspaceSettingsProps["theme"];

function Fixture() {
  const { locale, t } = useWorkspaceLocale();
  const [surface, setSurface] = useState(params.get("surface") ?? "settings");
  const result = useDesktopVersion("workspace");
  eligible = result.availability === "ready";
  useDesktopUpdateMenu(result.info, eligible, locale, () => { void controller.check(); });
  const props = { controller, info: result.info, availability: result.availability, onRetry: result.retry };
  chooseSurface = setSurface;
  if (surface === "discard") return <SettingsContent model={settingsModel} mainModel={settingsModel}
    initialPage="plugins" root="/fixture" production theme={theme} updater={controller} versionInfo={result.info}
    updateAvailability={result.availability} onClose={() => setSurface("notice")} onCreateSkill={() => {}} />;
  const settings = surface === "settings" || surface === "other-settings";
  return <div className={settings ? "hs wsd-app wss-app" : "hs wsd-app vg-app hd-redesign"} data-platform="macos" style={{ minHeight: "100vh", position: "relative" }}>
    {settings ? <><aside className="wss-nav"><h1>{t("ws.settings")}</h1><nav aria-label={t("ws.settings.navigation")}>
      <button onClick={() => setSurface("other-settings")} aria-current={surface === "other-settings" ? "page" : undefined}>{t("ws.settings.page.appearance")}</button>
      <button onClick={() => setSurface("settings")} aria-current={surface === "settings" ? "page" : undefined}>{t("ws.settings.page.updates")}</button>
    </nav></aside><main className="wss-main">
      <header className="wss-heading"><div><p>{t("ws.settings")} / {t("ws.settings.device")}</p>
        <h1>{t(surface === "settings" ? "ws.settings.page.updates" : "ws.settings.page.appearance")}</h1></div></header>
      {surface === "settings" ? <WorkspaceSoftwareUpdate {...props} /> :
        <><WorkspaceUpdateNotice controller={controller} info={result.info} inline onView={() => setSurface("settings")} />
          <label>{t("ws.settings.language")} <input id="fixture-focus" defaultValue={locale} /></label></>}
    </main></> : surface === "boot" ? <main className="wsd-boot"><h1>Hara</h1><p>{t("ws.boot.failed")}</p><WorkspaceBootUpdate {...props} /></main> :
      <main className="wss-main" style={{ gridColumn: "1 / -1" }}>
        <button id="fixture-menu" type="button" onClick={() => sendMenu()} disabled={!eligible}>{t("ws.updates.checkMenu")}</button>
        <p><input id="fixture-focus" aria-label={t("ws.settings.page.updates")} /></p>
        <WorkspaceUpdateNotice controller={controller} info={result.info} onView={() => setSurface("settings")} />
      </main>}
  </div>;
}

let chooseSurface: ((name: string) => void) | undefined;
Object.assign(window, {
  __HARA_UPDATE_FIXTURE__: {
    count: () => ({ ...counts }),
    menuEnabled: () => Boolean(registration?.enabled),
    sendMenu,
    choose: (name: string) => chooseSurface?.(name),
    enableVersion: () => { version = "ready"; },
    automatic: () => { void controller.check(false); },
    failDownload: () => {
      if (!rejectDownload) throw new Error("No synthetic download waiting");
      rejectDownload(new Error("synthetic invalid signature"));
      rejectDownload = undefined;
    },
    finish: (outcome: "latest" | "available" | "failure") => {
      const done = complete, fail = reject;
      complete = undefined;
      reject = undefined;
      if (!done || !fail) throw new Error("No synthetic check waiting");
      if (outcome === "failure") { fail(new Error("synthetic transport error")); return; }
      if (outcome === "latest") { done(null); return; }
      done({
        version: "1.3.3",
        close: async () => { counts.closes++; },
        download: async progress => {
          counts.downloads++;
          progress({ event: "Started", data: { contentLength: 1024 } });
          progress({ event: "Progress", data: { chunkLength: 512 } });
          await new Promise<void>((_done, fail) => { rejectDownload = error => {
            progress({ event: "Finished" });
            fail(error);
          }; });
        },
        install: async () => { counts.installs++; },
      });
    },
  },
});
createRoot(document.getElementById("root")!).render(<Fixture />);
