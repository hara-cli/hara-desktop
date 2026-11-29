import { SettingsActionResult } from "./SettingsActionDialog";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SettingsAdvanced } from "./SettingsChrome";
import { useWorkspaceLocale } from "./workspace-shell-hooks";
import { settingsTranslator } from "./settings-device-copy";
import { invoke } from "@tauri-apps/api/core";
import { checkDesktopUpdate, desktopUpdaterErrorCode } from "./desktop-updater";
import { WorkspaceUpdater, updateDefaults, UPDATE_SNOOZE_KEY, type UpdateView } from "./workspace-updater-state";
import type { Key, makeT } from "./i18n";
import { workspaceMessageText } from "./workspace-settings-copy";
import { ToggleSwitch } from "./ToggleSwitch";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import type { WorkspaceStartupView } from "./workspace-startup";
import { createEngineFreeUpdater, engineUnreachable, prepareWorkspaceUpdate, readLocalUpdatePreferences, withEngineOffline, writeLocalUpdatePreferences } from "./workspace-update-offline";
import { useDesktopVersion, type DesktopVersionInfo, type UpdateAvailability } from "./desktop-update-session";
export type { DesktopVersionInfo } from "./desktop-update-session";

const errorKey: Record<ReturnType<typeof desktopUpdaterErrorCode>, Key> = {
  architecture: "ws.updates.archMismatch",
  transport: "ws.updates.connectionFailed",
  signature: "ws.updates.signatureFailed",
  unknown: "ws.updates.serviceFailed",
};
const engineStopped = () => invoke<boolean>("workspace_engine_stopped");
const webStorage = () => { try { return localStorage; } catch { return null; } };
const noSubscribe = () => () => {};
const prepareOffline = async () => {
  const id = await invoke<number>("workspace_prepare_offline_update");
  return { release: () => invoke<void>("workspace_release_offline_update", { id }) };
};
export const unavailableWorkspaceUpdates = {
  info: null, availability: "unavailable" as const, retry: undefined,
  controller: createEngineFreeUpdater({
    check: checkDesktopUpdate, engineStopped, prepare: prepareOffline, restart: () => invoke("desktop_restart_for_update"),
    error: () => "ws.updates.serviceFailed", storage: null, publicUpdatesAllowed: () => false,
  }),
};

// Owned by the native Workspace entry, above the boot and connected surfaces.
export function useWorkspaceUpdater(model: WorkspaceDevModel | null, mode: "workspace" | "lab", recovery: boolean, getStartup: () => WorkspaceStartupView) {
  const version = useDesktopVersion(mode);
  const executionMode = useSyncExternalStore(model?.subscribe ?? noSubscribe,
    () => model?.getSnapshot().directory?.executionMode,
    () => model?.getSnapshot().directory?.executionMode);
  const availability = model && executionMode !== "workspace" ? "unavailable" : version.availability;
  const enabled = availability === "ready";
  const allowed = useRef(enabled);
  const engine = useRef(model);
  allowed.current = enabled;
  engine.current = model;
  const [controller] = useState(() => new WorkspaceUpdater({
    check: () => checkDesktopUpdate(),
    publicUpdatesAllowed: () => allowed.current,
    load: async () => {
      const host = engine.current;
      if (!host) return readLocalUpdatePreferences(webStorage());
      let value: ReturnType<typeof updateDefaults>;
      try { value = (await host.preferences()).updates ?? updateDefaults(); }
      catch (error) { if (engineUnreachable(error)) return readLocalUpdatePreferences(webStorage()); throw error; }
      if (!value.snooze) try {
        const old = JSON.parse(localStorage.getItem(UPDATE_SNOOZE_KEY) ?? "null");
        if (old && typeof old.version === "string" && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(old.version) && typeof old.until === "number") {
          value.snooze = { version: old.version, until: old.until };
        }
      } catch { /* Invalid cache never overrides stable preferences. */ }
      return value;
    },
    save: async (value, patch) => {
      writeLocalUpdatePreferences(webStorage(), value);
      const model = engine.current;
      await model?.saveUpdatePreferences(value, patch);
      try { localStorage.setItem(UPDATE_SNOOZE_KEY, JSON.stringify(value.snooze)); } catch { /* Stable host store is authoritative. */ }
    },
    activity: async () => {
      const model = engine.current;
      return model ? withEngineOffline(() => model.activity(), { running: 0 }, engineStopped)
        : { running: await engineStopped().catch(() => false) ? 0 : 1 };
    },
    prepare: () => prepareWorkspaceUpdate(getStartup, async model => {
      const { id } = await model.prepareUpdate();
      if (!id) throw new Error("Workspace engine did not issue an update lease");
      return { release: () => model.releaseUpdate(id) };
    }, prepareOffline),
    restart: () => invoke("desktop_restart_for_update"),
    error: (error, phase) => errorKey[desktopUpdaterErrorCode(error, phase)],
  }));
  const started = useRef<Promise<void> | null>(null);
  const loadedHost = useRef<WorkspaceDevModel | null>(null);
  useEffect(() => {
    if (!enabled) return;
    loadedHost.current = engine.current;
    started.current = controller.start();
    const wake = () => { if (document.visibilityState !== "hidden") void controller.wake(); };
    window.addEventListener("focus", wake); document.addEventListener("visibilitychange", wake);
    return () => {
      started.current = null;
      window.removeEventListener("focus", wake); document.removeEventListener("visibilitychange", wake);
      controller.dispose();
    };
  }, [controller, enabled]);
  useEffect(() => {
    if (!enabled || !model || loadedHost.current === model) return;
    let active = true;
    void started.current?.then(() => {
      if (active) { loadedHost.current = model; void controller.refreshPreferences(); }
    });
    return () => { active = false; };
  }, [controller, enabled, model]);
  useEffect(() => {
    if (!enabled || !recovery) return;
    let active = true;
    void started.current?.then(() => {
      const value = controller.getSnapshot();
      if (active && value.phase === "idle" && value.preferences.autoCheck) void controller.check(false);
    });
    return () => { active = false; };
  }, [controller, enabled, recovery]);
  return { ...version, availability, controller };
}

const titles: Record<UpdateView["phase"], Key> = {
  idle: "ws.updates.checkTitle", checking: "ws.updates.checking", latest: "ws.updates.latest",
  available: "ws.updates.available", downloading: "ws.updates.downloading",
  ready: "ws.updates.ready", error: "ws.updates.failed",
};

function updateTitle(value: UpdateView): Key {
  if (value.phase === "error" && value.failure === "automatic") return "ws.updates.autoFailed";
  if (value.phase === "error" && value.failure === "download") return "ws.updates.downloadFailed";
  return titles[value.phase];
}

export function canCheckUpdate(value: UpdateView) {
  return value.phase !== "ready" && value.phase !== "downloading" && !value.installing;
}

function UpdateCopy({ value, info, titleTag: Title = "strong" }: {
  value: UpdateView; info: DesktopVersionInfo | null; titleTag?: "strong" | "h2";
}) {
  const { locale, t: baseT } = useWorkspaceLocale();
  const t = settingsTranslator(baseT);
  return <div className="wss-update-copy" role={value.phase === "error" ? "alert" : "status"}>
    <Title>{t(updateTitle(value), { version: value.version })}</Title>
    {value.phase === "latest" && value.checkedAt != null && info ? <p>{t("ws.updates.checkedVersion", {
      version: info.desktop, time: new Date(value.checkedAt).toLocaleString(locale),
    })}</p> : null}
    {value.phase === "checking" ? <p>{t("ws.updates.checkNote")}</p> : null}
    {value.message ? <p className="wss-update-message">{workspaceMessageText(t, value.message)}</p> : null}
  </div>;
}

function UpdateAvailabilityNote({ availability }: { availability: UpdateAvailability }) {
  const { t } = useWorkspaceLocale();
  const key = availability === "loading" ? "ws.updates.readingVersion" :
    availability === "failed" ? "ws.updates.versionUnavailable" : "ws.updates.modeUnavailable";
  return <p role={availability === "failed" ? "alert" : "status"}>{t(key)}</p>;
}

type UpdateProps = { controller: WorkspaceUpdater; info: DesktopVersionInfo | null; availability?: UpdateAvailability; onRetry?: () => void };

/** Startup-failure surface uses the same owner while the Engine is unavailable. */
export function WorkspaceBootUpdate({ controller, info, availability = "unavailable", onRetry }: UpdateProps) {
  const value = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const { t } = useWorkspaceLocale();
  if (info?.isolatedDevelopment) return <DevelopmentUpdateVersion info={info} />;
  if (availability !== "ready") return <section className="wsd-boot-update">
    <UpdateAvailabilityNote availability={availability} />
    {availability === "failed" && onRetry ? <button type="button" onClick={onRetry}>{t("ws.updates.readVersionAgain")}</button> : null}
  </section>;
  return <section className="wsd-boot-update" data-update-state={value.phase}>
    <UpdateCopy value={value} info={info} />
    {value.phase === "downloading" ? <Progress value={value} t={t} /> : null}
    <div className="wsd-card-actions">
      {value.phase === "idle" || value.phase === "latest" || value.phase === "error" || (value.phase === "checking" && !value.notice) ?
        <button type="button" className="hs-btn sec" onClick={() => void controller.check()}>{t(value.phase === "error" ? "ws.action.retry" : "ws.updates.check")}</button> : null}
      {value.phase === "available" ? <button type="button" className="hs-btn" onClick={() => void controller.download()}>{t("ws.updates.download")}</button> : null}
      {value.phase === "ready" ? <button type="button" className="hs-btn" disabled={value.installing} onClick={() => void controller.restart()}>{t(value.installing ? "ws.updates.installing" : "ws.updates.restart")}</button> : null}
    </div>
  </section>;
}

function Progress({ value, t }: { value: UpdateView; t: ReturnType<typeof makeT> }) {
  return <progress max={value.total ?? 1} value={value.total ? value.downloaded : undefined} aria-label={t("ws.updates.progress")} />;
}

export function WorkspaceSoftwareUpdate({ controller, info, availability = info?.publicUpdatesAllowed === true ? "ready" : "unavailable", onRetry }: UpdateProps) {
  const value = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [copied, setCopied] = useState(false), [copyFailed, setCopyFailed] = useState(false);
  const { locale, t: baseT } = useWorkspaceLocale(); const t = settingsTranslator(baseT);
  const copyVersion = async () => {
    if (!info) return;
    setCopyFailed(false);
    try { await navigator.clipboard.writeText(`Hara Desktop ${info.desktop}\nCore ${info.engine}\n${info.channel} / ${info.arch}`); setCopied(true); }
    catch { setCopied(false); setCopyFailed(true); }
  };
  if (info?.isolatedDevelopment) return <DevelopmentUpdateVersion info={info} onCopyVersion={copyVersion} copied={copied} copyFailed={copyFailed} />;
  if (info?.isolatedCandidate) return <section className="wss-page-card"><h2>{t("ws.updates.candidate")}</h2><p>{t("ws.updates.candidateNote")}</p>
    <dl><dt>Desktop</dt><dd>{info.desktop}</dd><dt>{t("ws.updates.engine")}</dt><dd>{info.engine}</dd><dt>{t("ws.updates.channel")}</dt><dd>{info.channel}</dd><dt>{t("ws.updates.arch")}</dt><dd>{info.arch}</dd></dl>
    <button onClick={() => void copyVersion()}>{t(copied ? "ws.updates.copied" : "ws.updates.copy")}</button><SettingsActionResult text={copyFailed ? t("ws.updates.copyFailed") : ""} error /></section>;
  const active = availability === "ready";
  const percent = value.total ? Math.min(100, Math.floor(value.downloaded / value.total * 100)) : null;
  return <section className="wss-updates" aria-label={t("ws.settings.page.updates")}>
    <article className={`wss-update-card is-${active ? value.phase : availability}`} data-update-state={active ? value.phase : availability}>
      <span className="wss-update-symbol" aria-hidden>{active && value.phase === "latest" ? "✓" : value.phase === "error" ? "!" : "↻"}</span>
      <div>{active ? <UpdateCopy value={value} info={info} titleTag="h2" /> : <>
        <h2>{t("ws.updates.checkTitle")}</h2><UpdateAvailabilityNote availability={availability} />
      </>}
        {active && value.phase !== "latest" && value.phase !== "checking" && info ? <p>{t(
          value.phase === "ready" ? "ws.updates.readyNote" : value.phase === "downloading" ? "ws.updates.working" : "ws.updates.current",
          { version: info.desktop },
        )}</p> : null}
        {active && value.phase === "available" && value.notes ? <details><summary>{t("ws.updates.notes")}</summary><pre>{value.notes}</pre></details> : null}
        {active && value.phase === "downloading" ? <><Progress value={value} t={t} /><span>{percent === null ? `${Math.round(value.downloaded / 1024)} KB` : `${percent}%`}</span></> : null}
        <div className="wsd-card-actions">
          {availability === "failed" && onRetry ? <button type="button" className="wsd-primary" onClick={onRetry}>{t("ws.updates.readVersionAgain")}</button> : null}
          {!active || value.phase === "idle" || value.phase === "latest" || value.phase === "checking" || value.phase === "error" ?
            <button type="button" className={active ? "wsd-primary" : undefined} disabled={!active} aria-disabled={active && value.phase === "checking" && value.notice || undefined} onClick={() => { if (value.phase !== "checking" || !value.notice) void controller.check(); }}>{t(active && value.phase === "error" ? "ws.action.retry" : "ws.updates.check")}</button> : null}
          {active && value.phase === "available" ? <><button className="wsd-primary" onClick={() => void controller.download()}>{t("ws.updates.download")}</button><button onClick={() => void controller.later()}>{t("ws.updates.remind")}</button><button onClick={() => void controller.skip()}>{t("ws.updates.skip")}</button></> : null}
          {active && value.phase === "ready" ? <><button className="wsd-primary" disabled={value.installing} onClick={() => void controller.restart()}>{t(value.installing ? "ws.updates.installing" : "ws.updates.restart")}</button><button disabled={value.installing} onClick={() => controller.hideNotice()}>{t("ws.updates.later")}</button></> : null}
        </div>
      </div>
    </article>
    {active && value.preferenceMessage ? <p role="status" className="wss-callout">{workspaceMessageText(t, value.preferenceMessage)}</p> : null}
    {active ? <div className="wss-setting-row"><div><strong>{t("ws.updates.auto")}</strong><p>{t("ws.updates.lastChecked", { time: value.preferences.lastChecked != null ? new Date(value.preferences.lastChecked).toLocaleString(locale) : t("ws.updates.neverChecked") })}</p></div>
      <ToggleSwitch label={t("ws.updates.auto")} checked={value.preferences.autoCheck} onCheckedChange={checked => void controller.setAutoCheck(checked)} /></div> : null}
    {/* «Receive previews» is not released yet, so it has no entry (settings IA audit; DESIGN.md §11.6). */}
    <SettingsAdvanced page="updates" items={[t("ws.updates.cadenceShort"), t("ws.updates.versionForReports")]}>
      <p>{t("ws.updates.cadence")}</p>
      <section className="wss-version"><h3>{t("ws.updates.versionForReports")}</h3><dl><dt>Desktop</dt><dd>{info?.desktop ?? "—"}</dd><dt>{t("ws.updates.engine")}</dt><dd>{info?.engine ?? "—"}</dd><dt>{t("ws.updates.channel")}</dt><dd>{info?.channel ?? "—"}</dd><dt>{t("ws.updates.arch")}</dt><dd>{info?.arch ?? "—"}</dd></dl>
        <button disabled={!info} onClick={() => void copyVersion()}>{t(copied ? "ws.updates.copied" : "ws.updates.copy")}</button><SettingsActionResult text={copyFailed ? t("ws.updates.copyFailed") : ""} error /></section>
    </SettingsAdvanced>
  </section>;
}

/** Development builds are rebuilt by the local launcher; this view has no updater actions. */
export function DevelopmentUpdateVersion({ info, onCopyVersion, copied, copyFailed }: { info: DesktopVersionInfo; onCopyVersion?: () => Promise<void>; copied?: boolean; copyFailed?: boolean }) {
  const { t } = useWorkspaceLocale();
  return <section className="wss-page-card" data-update-state="development">
    <h2>{t("ws.updates.development")}</h2>
    <p>{t("ws.updates.developmentNote")}</p>
    <p><code>hara-desk-dev</code></p>
    <dl><dt>Desktop</dt><dd>{info.desktop}</dd><dt>{t("ws.updates.engine")}</dt><dd>{info.engine}</dd><dt>{t("ws.updates.arch")}</dt><dd>{info.arch}</dd></dl>
    {onCopyVersion ? <><button onClick={() => void onCopyVersion()}>{t(copied ? "ws.updates.copied" : "ws.updates.copy")}</button><SettingsActionResult text={copyFailed ? t("ws.updates.copyFailed") : ""} error /></> : null}
  </section>;
}

export function WorkspaceUpdateNotice({ controller, info = null, onView, inline = false, readOnly = false }: {
  controller: WorkspaceUpdater; info?: DesktopVersionInfo | null; onView?: () => void; inline?: boolean; readOnly?: boolean;
}) {
  const value = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const { t } = useWorkspaceLocale();
  const returnFocus = useRef<HTMLElement | null>(null);
  const dismiss = () => {
    controller.hideNotice();
    if (returnFocus.current?.isConnected) returnFocus.current.focus();
  };
  if (!value.notice || value.phase === "idle") return null;
  return <aside className={inline ? "wss-update-inline" : "wss-update-toast"} data-update-state={value.phase}
    onFocusCapture={event => {
      if (event.relatedTarget instanceof HTMLElement && !event.currentTarget.contains(event.relatedTarget)) returnFocus.current = event.relatedTarget;
    }}>
    <UpdateCopy value={value} info={info} />
    {value.phase === "downloading" ? <Progress value={value} t={t} /> : null}
    {!readOnly ? <div className="wsd-card-actions">
      {value.phase === "error" ? <button className="wsd-primary" onClick={() => void controller.check()}>{t("ws.action.retry")}</button> : null}
      {value.phase === "available" ? <>
        <button className="wsd-primary" onClick={() => void controller.download()}>{t("ws.updates.now")}</button>
        <button onClick={() => void controller.later()}>{t("ws.updates.later")}</button>
        <button onClick={() => void controller.skip()}>{t("ws.updates.skip")}</button>
      </> : <button disabled={value.installing} onClick={dismiss}>{t("ws.updates.dismiss")}</button>}
      {onView ? <button onClick={onView}>{t("ws.updates.view")}</button> : null}
    </div> : null}
  </aside>;
}
