import { connectionKeyIssue, currentConnectionId, currentConnectionKeyIssue, knownConnectionPlan } from "./settings-advanced-state";
import { SettingsActionDialog, SettingsActionResult } from "./SettingsActionDialog";
import { useEffect, useRef, useState } from "react";
import { ToggleSwitch } from "./ToggleSwitch";
import { WorkspaceConnectionForm } from "./WorkspaceRuntimeSettings";
import type { LegacyConnectionPreview, WorkspaceDevModel, WorkspaceDevSnapshot, WorkspaceFeatureView, WorkspaceModelConnection, WorkspacePreferenceView } from "./workspace-dev-state";
import { bindThemePreference, loadThemePreference, saveThemePreference, type ThemePreference } from "./theme";
import { connectionProbeKey, connectionProbeScope, type ConnectionProbeResult } from "./workspace-connection-probe";
import { connectionProbeMessage, WorkspaceConnectionProbe } from "./WorkspaceConnectionProbe";
import { useWorkspaceLocale } from "./workspace-shell-hooks";
import { settingsTranslator } from "./settings-device-copy";
import { settingsStateText } from "./workspace-settings-copy";
import { scheduleHumanText } from "./settings-schedule-text";
import { SettingsAdvanced, SettingsAttention, SettingsRowMenu, type SettingsAttentionItem } from "./SettingsChrome";
import { makeT, type Key, type Locale } from "./i18n";
import { watchSystemVisualPreferences } from "./system-visual-preferences";
import { applyAppearance, loadAppearance, saveAppearance, type VioletAppearance } from "./violet-appearance";
import { WorkspaceSchedulePicker } from "./WorkspaceSchedulePicker";
import { emptySchedulePicker, pickerToSchedule, scheduleToPicker, type SchedulePickerValue } from "./workspace-schedule-picker";

export function useStableWorkspaceTheme(model: WorkspaceDevModel) {
  const [preference, setPreference] = useState<ThemePreference>(loadThemePreference);
  const [appearance, setAppearance] = useState(loadAppearance);
  useEffect(() => { applyAppearance(appearance); return watchSystemVisualPreferences(system => applyAppearance(appearance, system)); }, [appearance]);
  const [settings, setSettings] = useState<WorkspacePreferenceView | null>(null), [notice, setNotice] = useState<"" | Key>("");
  const busy = useRef(false);
  useEffect(() => { let active = true; void model.preferences().then(value => { if (active) { setSettings(value); setPreference(value.theme); saveThemePreference(value.theme); } })
    .catch(() => { if (active) setNotice("ws.theme.loadFailed"); }); return () => { active = false; }; }, [model]);
  useEffect(() => bindThemePreference(preference), [preference]);
  const change = async (value: ThemePreference) => {
    if (!settings || settings.readOnly || busy.current) return false; busy.current = true;
    try { const current = await model.preferences(); const saved = await model.savePreference(value, current.revision); setSettings(saved); setPreference(saved.theme); saveThemePreference(saved.theme); setNotice(""); return true; }
    catch { setNotice("ws.theme.saveUnknown"); return false; }
    finally { busy.current = false; }
  };
  const changeDetails = async (executionDetails: "brief" | "detailed", collapseDetails: boolean) => {
    if (!settings || settings.readOnly || busy.current) return; busy.current = true;
    try { const saved = await model.saveDisplayPreference(executionDetails, collapseDetails); setSettings(saved); setNotice(""); }
    catch { setNotice("ws.theme.displayUnknown"); } finally { busy.current = false; }
  };
  const changeTimingDiagnostics = async (value: boolean) => {
    if (!settings || settings.readOnly || busy.current) return; busy.current = true;
    try { const saved = await model.saveTimingDiagnosticsPreference(value); setSettings(saved); setNotice(""); }
    catch { setNotice("ws.theme.displayUnknown"); } finally { busy.current = false; }
  };
  const changeAppearance = (next: Partial<VioletAppearance>) => {
    setAppearance(current => { const value = { ...current, ...next }; saveAppearance(value); return value; });
  };
  const summaryChange = useRef(false);
  const [summaryPending, setSummaryPending] = useState(false);
  const changeReasoningSummary = async (enabled: boolean) => {
    if (summaryChange.current || !model.supportsReasoningSummary?.()) return;
    summaryChange.current = true;
    setSummaryPending(true);
    // Apply and store only the local preference. The model clears published text before its RPC.
    changeAppearance({ showReasoningSummary: enabled });
    const accepted = await model.setReasoningSummary(enabled);
    setNotice(accepted ? "" : "ws.trace.reasoningSummary.syncFailed");
    setSummaryPending(false);
    summaryChange.current = false;
  };
  const chooseTheme = async (value: "violet-glass" | "obsidian" | "daylight") => {
    if (await change(value === "daylight" ? "light" : "dark")) changeAppearance({ darkTheme: value === "obsidian" ? "obsidian" : "violet-glass" });
  };
  return { preference, settings, notice, change, changeDetails, changeTimingDiagnostics, appearance, changeAppearance, chooseTheme, changeReasoningSummary, summaryPending };
}
export function WorkspaceThemeSettings({ theme, locale }: { theme: ReturnType<typeof useStableWorkspaceTheme>; locale?: Locale }) {
  const current = useWorkspaceLocale(), t = settingsTranslator(locale ? makeT(locale) : current.t);
  const appearance = theme.appearance ?? loadAppearance();
  const currentTheme = theme.preference === "light" ? "daylight" : appearance.darkTheme;
  return <section aria-label={t("ws.settings.appearance")}>
    <div className="vg-theme-options" role="group" aria-label={t("vg.appearance")}>{(["violet-glass", "obsidian", "daylight"] as const).map(value => <button type="button" key={value} className={`vg-theme-card ${value}`} aria-pressed={theme.preference !== "system" && currentTheme === value}
      disabled={!theme.settings || theme.settings.readOnly} onClick={() => void theme.chooseTheme(value)}><span className="vg-theme-swatch" aria-hidden /><strong>{value === "violet-glass" ? "Violet Glass" : value === "obsidian" ? "Obsidian" : "Daylight"}</strong><small>{t(value === "violet-glass" ? "vg.theme.violet" : value === "obsidian" ? "vg.theme.obsidian" : "vg.theme.daylight")}</small></button>)}</div>
    {/* One place for the theme: three cards plus «Follow system». All three stored values stay reachable:
        on = system; off = the card that matches what is showing now (settings IA audit, appearance). */}
    <div className="wss-setting-row"><span>{t("ws.theme.system")}</span><ToggleSwitch label={t("ws.theme.system")} checked={theme.preference === "system"} disabled={!theme.settings || theme.settings.readOnly}
      onCheckedChange={checked => void (checked ? theme.change("system") : theme.chooseTheme(systemPrefersLight() ? "daylight" : appearance.darkTheme))} /></div>
    <small className="wss-theme-note">{t("ws.theme.note")}</small>
    <label>{t("ws.display.mode")}<select aria-label={t("ws.display.mode")} value={theme.settings?.executionDetails ?? "brief"} disabled={!theme.settings || theme.settings.readOnly}
      onChange={event => void theme.changeDetails(event.target.value as "brief" | "detailed", theme.settings?.collapseDetails !== false)}><option value="brief">{t("ws.display.brief")}</option><option value="detailed">{t("ws.display.detailed")}</option></select></label>
    <div className="wss-setting-row"><span>{t("ws.display.collapse")}</span><ToggleSwitch label={t("ws.display.collapse")} checked={theme.settings?.collapseDetails !== false} disabled={!theme.settings || theme.settings.readOnly}
      onCheckedChange={checked => void theme.changeDetails(theme.settings?.executionDetails ?? "brief", checked)} /></div>
    {theme.notice ? <p role="alert">{t(theme.notice)}</p> : null}</section>;
}
const systemPrefersLight = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: light)").matches;
/** Appearance «Advanced»: transparency, motion, timing diagnostics and the brand colour note; defaults unchanged. */
export function WorkspaceAppearanceAdvanced({ theme, locale, liveTrace = false, reasoningSummary = false }: { theme: ReturnType<typeof useStableWorkspaceTheme>; locale?: Locale; liveTrace?: boolean; reasoningSummary?: boolean }) {
  const current = useWorkspaceLocale(), t = settingsTranslator(locale ? makeT(locale) : current.t);
  const appearance = theme.appearance ?? loadAppearance(), timing = theme.settings?.alwaysShowTimingDiagnostics === true;
  const customized = [...(appearance.transparency !== "system" ? [t("vg.transparency")] : []), ...(appearance.motion !== "system" ? [t("vg.motion")] : []), ...(timing ? [t("ws.stages.alwaysShow")] : []), ...(liveTrace && appearance.showLiveTrace === false ? [t("ws.trace.preference")] : []), ...(reasoningSummary && appearance.showReasoningSummary === false ? [t("ws.trace.reasoningSummary.preference")] : [])];
  return <SettingsAdvanced page="appearance" items={[t("vg.transparency"), t("vg.motion"), ...(reasoningSummary ? [t("ws.trace.reasoningSummary.preference")] : []), t("ws.settings.appearance.timing"), t("ws.settings.appearance.brand")]} customized={customized}>
    {(["transparency", "motion"] as const).map(kind => <div className="vg-material-pref" key={kind}><h3>{t(kind === "motion" ? "vg.motion" : "vg.transparency")}</h3><div role="group" aria-label={t(kind === "motion" ? "vg.motion" : "vg.transparency")}>{(kind === "motion" ? ["system", "off", "reduced", "standard"] as const : ["system", "off", "standard", "enhanced"] as const).map(value => <button key={value} type="button" aria-pressed={appearance[kind] === value} onClick={() => theme.changeAppearance({ [kind]: value })}>{t(value === "system" ? "ws.theme.system" : `vg.${value}`)}</button>)}</div></div>)}
    {liveTrace ? <div className="wss-setting-row"><span>{t("ws.trace.preference")}</span>
      <ToggleSwitch label={t("ws.trace.preference")} checked={appearance.showLiveTrace !== false}
        onCheckedChange={showLiveTrace => theme.changeAppearance({ showLiveTrace })} /></div> : null}
    {reasoningSummary ? <div className="wss-setting-row"><span>{t("ws.trace.reasoningSummary.preference")}</span>
      <ToggleSwitch label={t("ws.trace.reasoningSummary.preference")} checked={appearance.showReasoningSummary !== false}
        disabled={theme.summaryPending} onCheckedChange={checked => void theme.changeReasoningSummary(checked)} /></div> : null}
    <div className="wss-setting-row"><span>{t("ws.stages.alwaysShow")}</span><ToggleSwitch label={t("ws.stages.alwaysShow")} checked={timing} disabled={!theme.settings || theme.settings.readOnly}
      onCheckedChange={checked => void theme.changeTimingDiagnostics(checked)} /></div>
    <p className="vg-brand-note"><span aria-hidden />{t("vg.brand")} · #7C3AED</p>
  </SettingsAdvanced>;
}
export function WorkspaceConnections({ model, workspace, onDirty, onUpdates }: { model: WorkspaceDevModel; workspace: WorkspaceDevSnapshot; onDirty?: (value: boolean) => void; onUpdates?(): void }) {
  const { locale, t: baseT } = useWorkspaceLocale(); const t = settingsTranslator(baseT);
  const [editing, setEditing] = useState<WorkspaceModelConnection | null>(null), [adding, setAdding] = useState(false);
  const [legacy, setLegacy] = useState<LegacyConnectionPreview[]>([]), [confirmImport, setConfirmImport] = useState<LegacyConnectionPreview | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<WorkspaceModelConnection | null>(null), [notice, setNotice] = useState<"" | Key>("");
  const [savedKeyLabel, setSavedKeyLabel] = useState("");
  const [switchTarget, setSwitchTarget] = useState<{ row: WorkspaceModelConnection; snapshot: WorkspaceDevSnapshot } | null>(null);
  const [deleteSnapshot, setDeleteSnapshot] = useState<WorkspaceDevSnapshot | null>(null);
  const [replacement, setReplacement] = useState("");
  const [switchFailure, setSwitchFailure] = useState<string | null>(null);
  const [switchUnknown, setSwitchUnknown] = useState(false);
  const [probeResults, setProbeResults] = useState<Record<string, ConnectionProbeResult | null>>({});
  const [undo, setUndo] = useState<{ previous: string; selected: string; snapshot: WorkspaceDevSnapshot } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const timeout = setTimeout(() => setUndo(null), 6000);
    return () => clearTimeout(timeout);
  }, [undo]);
  const [pending, setPending] = useState(false), fence = useRef(false);
  const migrationPending = workspace.connections.migrationPending === true, unavailable = workspace.connections.unavailable === true;
  const readOnly = workspace.connections.readOnly === true || migrationPending || unavailable;
  useEffect(() => () => onDirty?.(false), [onDirty]);
  useEffect(() => { let active = true; void model.legacyConnections().then(rows => { if (active) setLegacy(rows); }).catch(() => { if (active) setNotice("ws.connections.legacyUnavailable"); });
    return () => { active = false; }; }, [model, workspace.workspaceId, workspace.resourceGeneration]);
  const perform = async (action: () => Promise<void>) => { if (fence.current) return; fence.current = true; setPending(true); setNotice("");
    try { await action(); setNotice(confirmDelete ? "ws.connections.deleted" : "ws.connections.updated"); setConfirmDelete(null); setConfirmImport(null); }
    catch { setNotice("ws.connections.unknown"); }
    finally { fence.current = false; setPending(false); } };
  const active = workspace.connections.connections.filter(row => row.status === "active");
  const retryMigration = () => void perform(async () => {
    await model.workspaceRequest("workspace.connection.migration.retry", { expectedRevision: workspace.connections.revision, approved: true }); await model.refresh();
  });
  const cleanup = (connection: WorkspaceModelConnection) => void perform(async () => { await model.workspaceRequest("workspace.connection.cleanup", { connectionId: connection.id, expectedRevision: workspace.connections.revision, approved: true }); await model.refresh(); });
  const currentId = currentConnectionId(workspace.connections);
  const current = active.find(row => row.id === currentId);
  const sameCatalog = (a: WorkspaceDevSnapshot, b: WorkspaceDevSnapshot) => a.workspaceId === b.workspaceId
    && a.resourceGeneration === b.resourceGeneration && a.selectedAgentId === b.selectedAgentId
    && a.connections.revision === b.connections.revision;
  const switchScope = switchTarget && model.supportsConnectionProbe?.() ? connectionProbeScope(switchTarget.snapshot, switchTarget.row.id) : null;
  const canSwitchDirectly = !switchScope || probeResults[connectionProbeKey(switchScope)]?.outcome.kind === "available";
  const switchConnection = async (check: boolean) => {
    if (!switchTarget || fence.current || switchUnknown || readOnly || !sameCatalog(switchTarget.snapshot, workspace)) return;
    const { row, snapshot } = switchTarget;
    setSwitchFailure(null); setPending(true); fence.current = true;
    let selectionStarted = false;
    try {
      if (check) {
        const receipt = switchScope ? await model.probeConnection(switchScope) : null;
        if (!receipt || receipt.outcome.kind !== "available") {
          const reason = receipt ? connectionProbeMessage(receipt, baseT) : t("ws.connections.probe.failed");
          setSwitchFailure(t("ws.connections.switchTestFailed", { reason }));
          return;
        }
      }
      selectionStarted = true;
      await model.changeConnection(row.id, false, snapshot);
      const next = model.getSnapshot().workspace;
      const previous = snapshot.connections.defaultConnectionId;
      if (next?.workspaceId === snapshot.workspaceId && next.resourceGeneration === snapshot.resourceGeneration
        && next.connections.defaultConnectionId === row.id && previous && previous !== row.id) {
        setUndo({ previous, selected: row.id, snapshot: next });
      }
      setSwitchTarget(null);
    } catch {
      setSwitchUnknown(selectionStarted);
      setSwitchFailure(t(selectionStarted ? "ws.connections.unknown" : "ws.connections.probe.failed"));
      if (selectionStarted) await model.refresh();
    }
    finally { setPending(false); fence.current = false; }
  };
  const deleteCurrent = confirmDelete?.id === currentId;
  const replacements = active.filter(row => row.id !== confirmDelete?.id && row.keySaved === true && !connectionKeyIssue(row));
  const deleteConnection = () => {
    if (!confirmDelete || !deleteSnapshot || !sameCatalog(deleteSnapshot, workspace) || readOnly) return;
    void perform(async () => {
      let expected = deleteSnapshot;
      if (deleteCurrent && active.length > 1) {
        if (!replacements.some(row => row.id === replacement)) throw new Error("replacement required");
        await model.changeConnection(replacement, false, expected);
        const next = model.getSnapshot().workspace;
        if (!next || next.workspaceId !== expected.workspaceId || next.resourceGeneration !== expected.resourceGeneration
          || next.selectedAgentId !== expected.selectedAgentId || next.connections.defaultConnectionId !== replacement
          || next.connections.revision !== expected.connections.revision + 1) throw new Error("selection changed");
        expected = next;
      }
      await model.changeConnection(confirmDelete.id, true, expected);
    });
  };
  const currentProblem = currentConnectionKeyIssue(workspace.connections);
  const currentKeyInvalid = currentProblem && connectionKeyIssue(currentProblem) === "invalid";
  const edit = (connection: WorkspaceModelConnection) => { if (readOnly) return; setNotice(""); setEditing(connection); setAdding(false); };
  // States that need the user are pinned on top with their one action (settings IA audit, connections).
  const attention: SettingsAttentionItem[] = [
    ...(unavailable || workspace.connections.recovered ? [{ id: "read-only", text: t(unavailable ? "ws.connections.unavailable" : "ws.connections.recovered"),
      action: { disabled: pending, label: t("ws.connections.reloadList"), onClick: () => void perform(async () => {
        await model.refresh();
        if (model.getSnapshot().error) throw new Error("refresh failed");
      }) } }] : readOnly && !migrationPending ? [{ id: "read-only", text: t("ws.connections.newerStore"),
      action: onUpdates ? { label: t("ws.connections.softwareUpdate"), onClick: onUpdates } : undefined }] : []),
    ...(migrationPending && !unavailable && !workspace.connections.recovered ? [{ id: "migration", text: t("ws.connections.migrationPending"), action: { disabled: pending, onClick: retryMigration,
      label: workspace.connections.connections.some(row => row.keySaved === false) ? t("ws.connections.confirmMigrate", { n: workspace.connections.connections.filter(row => !row.credentialRequired).length, workspace: workspace.label }) : t("ws.connections.retryMigration") } }] : []),
    ...(currentProblem && !readOnly ? [{ id: `key-${currentProblem.id}`,
      text: t(currentKeyInvalid ? "ws.connections.attention.invalidKey" : "ws.connections.attention.keyRequired", { name: currentProblem.label }),
      action: { label: t(currentKeyInvalid ? "ws.connections.attention.updateKey" : "ws.connections.addKey"),
        disabled: pending || readOnly, onClick: () => edit(currentProblem) } }] : []),
    ...workspace.connections.connections.filter(row => row.cleanupPending).map(connection => ({ id: `cleanup-${connection.id}`, text: t("ws.connections.attention.cleanup", { name: connection.label }),
      action: { label: t("ws.connections.cleanup"), disabled: pending || readOnly, onClick: () => cleanup(connection) } })),
  ];
  const keySavedNotice = notice === "ws.connections.keySavedUntested";
  const result = !switchTarget && !confirmImport && !confirmDelete && !editing && !adding && notice
    ? (keySavedNotice ? t("ws.connections.keySavedUntested", { name: savedKeyLabel }) : t(notice)) : "";
  return <section className="wss-model-connections" aria-label={t("ws.connections.title")}>
    <SettingsAttention items={attention.slice(0, 1)} />
    {attention.length > 1 ? <details><summary>{t("ws.connections.moreAttention", { n: attention.length - 1 })}</summary>
      <SettingsAttention items={attention.slice(1)} /></details> : null}
    <h3>{t("ws.connections.heading")}</h3>
    <p className="wss-connections-scope">{t("ws.connections.currentSemantics")}</p>
    <SettingsActionResult text={result} error={notice === "ws.connections.unknown"} neutral={keySavedNotice} />
    {undo && sameCatalog(undo.snapshot, workspace) && workspace.connections.defaultConnectionId === undo.selected ? <div className="wss-connection-undo">
      <span role="status">{t("ws.connections.switched")}</span><button disabled={pending} onClick={() => {
        setUndo(null); void perform(() => model.changeConnection(undo.previous, false, undo.snapshot));
      }}>{t("ws.connections.undo")}</button></div> : null}
    {!active.length && !readOnly ? <p>{t("ws.connections.empty")}</p> : null}
    <div className="wss-connection-list">
    {[...(current ? [current] : []), ...active.filter(row => row.id !== currentId)].map(connection => {
      const keyIssue = connectionKeyIssue(connection);
      const probe = !keyIssue && model.supportsConnectionProbe?.() ? connectionProbeScope(workspace, connection.id) : null;
      const plan = knownConnectionPlan(connection.baseURL, connection.provider);
      const protocol = t(connection.provider === "anthropic" ? "ws.connections.anthropic"
        : plan && model.supportsConnectionResponses?.() ? "ws.connections.responses" : "ws.connections.openai");
      return <div className="wsd-connection wsd-connection-row" key={connection.id} data-current={connection.id === currentId}>
        <div className="wsd-connection-main">
          <strong>{connection.label}{connection.id === currentId ? <span className="wsd-pill">{t(migrationPending || keyIssue === "missing" ? "ws.connections.originalPending" : "ws.connections.current")}</span> : null}</strong>
          <small>{plan ? `${t("ws.connections.detectedPlan", { plan: t(`ws.connections.plan.${plan}`) })} · ${protocol}`
            : `${t("ws.connections.customType")} · ${protocol}`} · {connection.defaultModel}</small>
          <small>{keyIssue === "missing" && !migrationPending ? t("ws.connections.missingKey") : t("ws.connections.mask", { state: t(keyIssue === "invalid" ? "ws.connections.invalidKey" : migrationPending ? "ws.connections.pending" : "ws.connections.savedKey") })}</small>
          {!probe && !keyIssue && !readOnly ? <small>{t("ws.connections.probe.unchecked")}</small> : null}
        </div>
        <div className="wsd-card-actions">
          {probe ? <WorkspaceConnectionProbe key={connectionProbeKey(probe)} model={model} scope={probe} label={connection.label} locale={locale} disabled={pending}
            onResult={receipt => setProbeResults(results => ({ ...results, [connectionProbeKey(probe)]: receipt }))}
            onChangeKey={() => edit(connection)} /> : keyIssue && connection.id !== currentId && !migrationPending
            ? <button disabled={pending || readOnly} onClick={() => edit(connection)}>{t(keyIssue === "invalid" ? "ws.connections.attention.updateKey" : "ws.connections.addKey")}</button> : null}
          {!readOnly ? <SettingsRowMenu label={connection.label} disabled={pending} items={[
            ...(connection.id !== currentId && !keyIssue ? [{ id: "switch", label: t("ws.connections.setCurrent"), onSelect: () => {
              setNotice(""); setSwitchFailure(null); setSwitchUnknown(false); setSwitchTarget({ row: connection, snapshot: workspace });
            } }] : []),
            { id: "edit", label: t("ws.connections.edit"), onSelect: () => edit(connection) },
            { id: "delete", label: t("ws.connections.deleteMenu"), danger: true, onSelect: () => {
              setNotice(""); setReplacement(""); setDeleteSnapshot(workspace); setConfirmDelete(connection);
            } }]} /> : null}
        </div>
      </div>;
    })}
    </div>
    <button disabled={pending || readOnly} onClick={() => { setNotice(""); setAdding(current => !current); setEditing(null); }}>{t("ws.connections.add")}</button>
    {switchTarget ? <SettingsActionDialog closeLabel={t("ws.close")} label={t("ws.connections.setCurrent")} pending={pending} onClose={() => setSwitchTarget(null)}>
      <h3>{t("ws.connections.switchTitle", { name: switchTarget.row.label })}</h3>
      <p>{t("ws.connections.currentSemantics")}</p>
      <SettingsActionResult text={switchFailure ?? ""} error />
      <div className="wsd-card-actions">
        <button data-settings-cancel disabled={pending} onClick={() => setSwitchTarget(null)}>{t("ws.cancel")}</button>
        {!canSwitchDirectly ? <button disabled={pending || readOnly || switchUnknown || !sameCatalog(switchTarget.snapshot, workspace)} onClick={() => void switchConnection(false)}>{t("ws.connections.switchWithoutCheck")}</button> : null}
        <button className="wsd-primary" disabled={pending || readOnly || switchUnknown || !sameCatalog(switchTarget.snapshot, workspace)}
          onClick={() => void switchConnection(!canSwitchDirectly)}>{t(canSwitchDirectly ? "ws.connections.setCurrent" : "ws.connections.checkAndSwitch")}</button>
      </div></SettingsActionDialog> : null}
    {!readOnly && (adding || editing) ? <SettingsActionDialog closeLabel={t("ws.close")} key={editing ? `${editing.id}:${editing.revision ?? 0}` : "new"} label={t(editing ? "ws.connections.edit" : "ws.connections.add")} pending={pending} initialFocus="field" onClose={() => { if (!pending && !fence.current) { setEditing(null); setAdding(false); } }}>
      <h3>{t(editing ? "ws.connections.edit" : "ws.connections.add")}</h3>
      <WorkspaceConnectionForm model={model} existing={editing ?? undefined} settingsModels={workspace} keyNote={t(!editing && !workspace.connections.connections.some(connection => connection.keySaved) ? "ws.connections.keyNoteFirst" : "ws.connections.keyNoteShort")} firstKey={!workspace.connections.connections.some(connection => connection.keySaved)} onDirty={onDirty} onPending={value => { fence.current = value; setPending(value); }}
        onEditSaved={id => { const row = active.find(connection => connection.id === id); if (row) edit(row); }}
        onCancel={() => { fence.current = false; setEditing(null); setAdding(false); setPending(false); }} onSaved={({ keySaved, label }) => {
          fence.current = false; setEditing(null); setAdding(false); setPending(false);
          setSavedKeyLabel(keySaved ? label : "");
          setNotice(keySaved ? "ws.connections.keySavedUntested" : "ws.connections.updated");
        }} />
    </SettingsActionDialog> : null}
    {legacy.length ? <details className="wsd-legacy-import" open={active.length === 0}><summary>{t("ws.connections.legacyFound")}</summary><p>{t("ws.connections.importNote")}</p>
      {legacy.map(row => <div className="wsd-connection" key={row.id}><strong>{row.label}</strong><small>{row.provider} · {row.defaultModel}</small><code>{row.baseURL}</code><small>{t("ws.connections.mask", { state: t("ws.connections.pending") })}</small>
        <button disabled={pending || readOnly || !row.keySaved} onClick={() => { setNotice(""); setConfirmImport(row); }}>{t("ws.connections.import")}</button></div>)}</details> : null}
    {confirmImport ? <SettingsActionDialog closeLabel={t("ws.close")} label={t("ws.connections.confirmImport")} pending={pending} onClose={() => { if (!pending && !fence.current) { setConfirmImport(null); setNotice(""); } }}><h3>{t("ws.connections.importTitle", { name: confirmImport.label })}</h3><p>{confirmImport.provider} · {confirmImport.defaultModel}</p><code>{confirmImport.baseURL}</code><p>{t("ws.connections.importConfirmNote")}</p>
      <SettingsActionResult text={notice === "ws.connections.unknown" ? t(notice) : ""} error /><div className="wsd-card-actions"><button data-settings-cancel disabled={pending} onClick={() => { setConfirmImport(null); setNotice(""); }}>{t("ws.cancel")}</button><button disabled={pending || readOnly} onClick={() => void perform(() => model.importConnection(confirmImport.id))}>{t("ws.connections.importConfirm")}</button></div></SettingsActionDialog> : null}
    {confirmDelete ? <SettingsActionDialog closeLabel={t("ws.close")} label={t("ws.connections.confirmDelete")} pending={pending} onClose={() => { if (!pending && !fence.current) { setConfirmDelete(null); setNotice(""); } }}><h3>{t("ws.connections.deleteTitle", { name: confirmDelete.label })}</h3><p>{t("ws.connections.deleteImpact")}</p>
      <p>{t("ws.connections.deleteTaskImpact")}</p>
      {deleteCurrent && replacements.length ? <p>{t("ws.connections.deleteReplacementImpact")}</p> : null}
      {deleteCurrent && active.length > 1 && !replacements.length ? <p>{t("ws.connections.deleteNoReplacement")}</p> : null}
      {deleteCurrent && replacements.length ? <label>{t("ws.connections.replacement")}
        <select value={replacement} disabled={pending || readOnly} onChange={event => setReplacement(event.target.value)}>
          <option value="">{t("ws.connections.chooseReplacement")}</option>
          {replacements.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
        </select></label> : null}
      <SettingsActionResult text={notice === "ws.connections.unknown" ? t(notice) : ""} error /><div className="wsd-card-actions"><button data-settings-cancel disabled={pending} onClick={() => { setConfirmDelete(null); setNotice(""); }}>{t("ws.cancel")}</button><button className="wss-action-danger" disabled={pending || readOnly || !deleteSnapshot || !sameCatalog(deleteSnapshot, workspace)
        || deleteCurrent && active.length > 1 && !replacements.some(row => row.id === replacement)} onClick={deleteConnection}>{t("ws.connections.deleteConfirm")}</button></div></SettingsActionDialog> : null}
    <SettingsAdvanced page="connections" items={[t("ws.connections.advanced.urls"), t("ws.connections.advanced.keyStorage"), t("ws.connections.advanced.scope")]}>
      {active.length ? <dl className="wsd-connection-urls">{active.map(connection => <div key={connection.id}><dt>{connection.label}</dt><dd><code className="wsd-root">{connection.baseURL}</code></dd></div>)}</dl> : null}
      <p>{t("ws.connections.keyNote")}</p><p>{t("ws.connections.scopeNote")}</p>
    </SettingsAdvanced>
  </section>;
}
/** Schedules not created in chat or on this page are still run by the legacy scheduler. */
function isLegacySchedule(row: { source?: string }): boolean { return row.source !== "chat" && row.source !== "workspace"; }
export function WorkspaceFeaturePanel({ model, workspace, kind, onClose, onDirty, onCreateSkill }: { model: WorkspaceDevModel; workspace: WorkspaceDevSnapshot; kind: "schedules" | "skills"; onClose?: () => void; onDirty?: (value: boolean) => void; onCreateSkill?: () => void }) {
  const { locale, t } = useWorkspaceLocale();
  const [value, setValue] = useState<WorkspaceFeatureView | null>(null), [notice, setNotice] = useState<"" | Key>(""), [pending, setPending] = useState(false);
  const [editor, setEditor] = useState<{ id: string; content: string } | null>(null);
  const [scheduleEditor, setScheduleEditor] = useState<{ id: string; name: string; task: string; picker: SchedulePickerValue; agentId: string; enabled: boolean; creating: boolean } | null>(null);
  const [repeatConfirm, setRepeatConfirm] = useState(false);
  const [scheduleDelete, setScheduleDelete] = useState<{ id: string; name: string } | null>(null), [upgrade, setUpgrade] = useState<WorkspaceFeatureView["skills"][number] | null>(null);
  const busy = useRef(false);
  useEffect(() => { onDirty?.(Boolean(editor || scheduleEditor || scheduleDelete)); return () => onDirty?.(false); }, [editor, scheduleEditor, scheduleDelete, onDirty]);
  useEffect(() => { let active = true; void model.workspaceRequest<WorkspaceFeatureView>("workspace.features.list").then(rows => { if (active) setValue(rows); })
    .catch(() => { if (active) setNotice("ws.features.loadFailed"); }); return () => { active = false; }; }, [model, workspace.workspaceId, workspace.resourceGeneration]);
  const reloadFeatures = async () => {
    if (busy.current) return; busy.current = true; setPending(true); setNotice("");
    try { setValue(await model.workspaceRequest<WorkspaceFeatureView>("workspace.features.list")); }
    catch { setNotice("ws.features.loadFailed"); }
    finally { busy.current = false; setPending(false); }
  };
  const runningSchedule = Boolean(value?.scheduler?.schedules.some(row => row.lastRun?.state === "running"));
  useEffect(() => { if (!runningSchedule) return; let active = true; const timer = setInterval(() => {
    void model.workspaceRequest<WorkspaceFeatureView>("workspace.features.list").then(rows => { if (active) setValue(rows); }).catch(() => { if (active) setNotice("ws.schedules.checking"); });
  }, 1500); return () => { active = false; clearInterval(timer); }; }, [model, runningSchedule, workspace.workspaceId, workspace.resourceGeneration]);
  const update = async (id: string, enabled: boolean, version?: string) => { if (!value || busy.current) return; busy.current = true; setPending(true); setNotice("");
    try { setValue(await model.workspaceRequest<WorkspaceFeatureView>("workspace.features.update", { kind: kind === "skills" ? "skill" : "schedule", id, enabled, expectedRevision: value.revision, ...(version ? { version } : {}) })); setUpgrade(null); setNotice("ws.features.saved"); }
    catch { setNotice("ws.features.saveUnknown"); } finally { busy.current = false; setPending(false); } };
  const editSkill = async (id: string) => { if (busy.current) return; busy.current = true; setPending(true); setNotice("");
    try { const row = await model.workspaceRequest<{ id: string; content: string }>("workspace.skill.read", { id }); setEditor({ id: row.id, content: row.content }); }
    catch { setNotice("ws.skills.readFailed"); } finally { busy.current = false; setPending(false); } };
  const saveSkill = async () => { if (!value || !editor || busy.current) return; busy.current = true; setPending(true); setNotice("");
    try { setValue(await model.workspaceRequest<WorkspaceFeatureView>("workspace.skill.fork", { id: editor.id, content: editor.content, expectedRevision: value.revision, approved: true })); setEditor(null); setNotice("ws.skills.copySaved"); }
    catch { setNotice("ws.skills.saveUnknown"); } finally { busy.current = false; setPending(false); } };
  const editSchedule = async (confirmed = false) => { if (!value || !scheduleEditor || busy.current) return;
    const { id, name, task, picker, agentId, enabled } = scheduleEditor;
    if (!name.trim() || !task.trim() || !agentId) { setNotice("ws.schedules.invalidFields"); return; }
    let schedule;
    try { schedule = pickerToSchedule(picker); } catch { setNotice("ws.schedules.invalidTime"); return; }
    if (schedule.kind !== "once" && !confirmed) { setRepeatConfirm(true); return; }
    busy.current = true; setPending(true);
    try { setValue(await model.workspaceRequest<WorkspaceFeatureView>("workspace.schedule.save", { input: { id, name: name.trim(), task: task.trim(), tz: picker.tz.trim(), agentId, enabled, schedule }, expectedRevision: value.revision, approved: true })); setScheduleEditor(null); setRepeatConfirm(false); setNotice("ws.schedules.saved"); }
    catch { setNotice("ws.features.saveUnknown"); } finally { busy.current = false; setPending(false); }
  };
  const deleteSchedule = async () => { if (!value || !scheduleDelete || busy.current) return; busy.current = true; setPending(true);
    try { setValue(await model.workspaceRequest<WorkspaceFeatureView>("workspace.schedule.delete", { id: scheduleDelete.id, expectedRevision: value.revision, approved: true })); setScheduleDelete(null); setNotice("ws.schedules.deleted"); }
    catch { setNotice("ws.features.saveUnknown"); } finally { busy.current = false; setPending(false); }
  };
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const agentName = (agentId?: string) => workspace.agents.find(agent => agent.agentId === agentId)?.identity.displayName ?? "—";
  const sourceText = (source?: string) => t(source === "chat" ? "ws.schedules.chatSource" : source === "workspace" ? "ws.schedules.manualSource" : "ws.schedules.legacySource");
  return <section className="wsd-feature-panel" aria-label={t(kind === "skills" ? "ws.skills.title" : "ws.schedules.title")}>{onClose ? <button onClick={onClose}>{t("ws.settings.back")}</button> : null}
    <h2>{t(kind === "skills" ? "ws.settings.page.skills" : "ws.settings.page.schedules")}</h2><p>{t("ws.features.scope", { workspace: workspace.label })}</p>
    {!value ? <><p role={notice ? "alert" : "status"}>{t(notice || "ws.settings.loading")}</p>{notice ? <button type="button" disabled={pending} onClick={() => void reloadFeatures()}>{t("ws.action.retry")}</button> : null}</> : kind === "skills" ? <>
      {onCreateSkill ? <button onClick={onCreateSkill}>{t("ws.skills.create")}</button> : null}
      {/* Settings IA audit (S2b): Core skill rows have no name field, so the id stays the name (nothing invented).
          A one-line summary, the switch and a «New version» mark stay visible; source, version hash and the full
          description go in a «Details» fold; editing the private copy is in the row's ⋯ menu. */}
      {!value.skills.length ? <p>{t("ws.skills.empty")}</p> : value.skills.map(row => {
        const newer = row.locked && row.source === "global" && row.availableVersion !== row.version;
        return <div className="wsd-connection wsd-skill-row" key={row.id}>
          <div className="wsd-skill-head"><strong>{row.id}</strong>{newer ? <span className="wsd-skill-new">{t("ws.skills.newVersion")}</span> : null}
            {row.locked ? <SettingsRowMenu label={row.id} disabled={pending} items={[{ id: "edit", label: t("ws.skills.edit"), onSelect: () => void editSkill(row.id) }]} /> : null}</div>
          {row.description ? <p className="wsd-skill-summary" title={row.description}>{row.description}</p> : null}
          <label><ToggleSwitch label={t("ws.skills.allow")} disabled={pending} checked={row.enabled} onCheckedChange={checked => void update(row.id, checked, row.version)} />{t("ws.skills.allow")}</label>
          {newer ? <button disabled={pending} onClick={() => { setNotice(""); setUpgrade(row); }}>{t("ws.skills.review")}</button> : null}
          <details className="wsd-runtime-details"><summary>{t("ws.skills.details")}</summary>
            {row.description ? <p>{row.description}</p> : null}
            <small>{t(row.source === "private" ? "ws.skills.private" : "ws.skills.global")} · {row.version.slice(0, 12)} · {t(row.locked ? "ws.skills.pinned" : "ws.skills.disabled")}</small></details>
        </div>; })}
      <SettingsAdvanced page="skills" items={[t("ws.skills.howItWorks")]}><p>{t("ws.skills.note")}</p></SettingsAdvanced>
      {upgrade ? <SettingsActionDialog closeLabel={t("ws.close")} label={t("ws.skills.confirmUpdate")} pending={pending} onClose={() => { if (!pending && !busy.current) { setUpgrade(null); setNotice(""); } }}><h3>{t("ws.skills.updateTitle", { name: upgrade.id })}</h3><p>{t("ws.skills.updateNote", { from: upgrade.version.slice(0, 12), to: upgrade.availableVersion.slice(0, 12) })}</p>
        <SettingsActionResult text={notice ? t(notice) : ""} error /><div className="wsd-card-actions"><button data-settings-cancel disabled={pending} onClick={() => { setUpgrade(null); setNotice(""); }}>{t("ws.cancel")}</button><button disabled={pending} onClick={() => void update(upgrade.id, upgrade.enabled, upgrade.availableVersion)}>{t("ws.skills.update")}</button></div></SettingsActionDialog> : null}
      {editor ? <SettingsActionDialog closeLabel={t("ws.close")} label={t("ws.skills.editPrivate")} pending={pending} initialFocus="field" onClose={() => { if (!pending && !busy.current) { setEditor(null); setNotice(""); } }}><h3>{t("ws.skills.privateTitle", { name: editor.id })}</h3><p>{t("ws.skills.editNote")}</p>
        <textarea aria-label={t("ws.skills.instructions")} value={editor.content} disabled={pending} maxLength={64000} onChange={event => setEditor(current => current ? { ...current, content: event.target.value } : null)} />
        <SettingsActionResult text={notice ? t(notice) : ""} error /><div className="wsd-card-actions"><button data-settings-cancel disabled={pending} onClick={() => { setEditor(null); setNotice(""); }}>{t("ws.cancel")}</button><button disabled={pending} onClick={() => void saveSkill()}>{t("ws.skills.save")}</button></div></SettingsActionDialog> : null}</> : <>
      <SettingsAttention items={value.schedules.some(isLegacySchedule) ? [{ id: "legacy", text: t("ws.schedules.legacyNote") }] : []} />
      <button disabled={pending || !workspace.agents.some(agent => agent.state === "active")} onClick={() => { setScheduleEditor({ id: crypto.randomUUID(), name: "", task: "", picker: emptySchedulePicker(),
        agentId: workspace.agents.find(agent => agent.agentId === workspace.selectedAgentId && agent.state === "active")?.agentId ?? workspace.agents.find(agent => agent.state === "active")?.agentId ?? "",
        enabled: true, creating: true }); setRepeatConfirm(false); setNotice(""); }}>{t("ws.schedules.add")}</button>
      <p className="wsd-schedule-hint">{t("ws.schedules.chatHint")}</p>
      {!value.schedules.length ? <p>{t("ws.schedules.empty")}</p> : value.schedules.map(row => { const status = value.scheduler?.schedules.find(item => item.id === row.id); return <div className="wsd-connection wsd-schedule-row" key={row.id}><div className="wsd-schedule-main"><strong>{row.name}</strong><small className="wsd-schedule-when">{scheduleHumanText(row.schedule, row.tz ?? localTz, t)} · {t("ws.schedules.byAgent", { name: agentName(row.agentId) })}</small>
        <small>{t(row.enabled ? "ws.schedules.enabled" : "ws.schedules.off")}</small>
        <small className={status?.lastRun?.state === "blocked" ? "wsd-schedule-failed" : undefined}>{status?.awaitingHandoff ? t("ws.schedules.handoff") : status?.lastRun ? t("ws.schedules.last", { state: settingsStateText(t, status.lastRun.state), reason: status.lastRun.reason ? ` · ${status.lastRun.reason}` : "" }) : t("ws.schedules.never")}</small>
        <small>{t("ws.schedules.next", { time: status?.nextRunAt ? new Date(status.nextRunAt).toLocaleString(locale) : "—" })}</small>
        </div>{row.agentId && row.task && (row.source === "chat" || row.source === "workspace") ? <SettingsRowMenu label={row.name} disabled={pending} items={[
          { id: "edit", label: t("ws.schedules.edit"), onSelect: () => { setNotice(""); setScheduleEditor({ id: row.id, name: row.name, task: row.task!, picker: scheduleToPicker(row.schedule, row.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone), agentId: row.agentId!, enabled: row.enabled, creating: false }); setRepeatConfirm(false); } },
          { id: "delete", label: t("ws.schedules.deleteMenu"), danger: true, onSelect: () => { setNotice(""); setScheduleDelete({ id: row.id, name: row.name }); } }]} /> : null}</div>; })}
      <SettingsAdvanced page="schedules" items={[t("ws.schedules.advanced.expr"), t("ws.schedules.advanced.source"), t("ws.schedules.history"), t("ws.schedules.advanced.rules")]}>
        {value.schedules.length ? <dl className="wsd-schedule-technical">{value.schedules.map(row => { const status = value.scheduler?.schedules.find(item => item.id === row.id); return <div key={row.id}>
          <dt>{row.name}</dt><dd><code>{row.schedule.expr ?? row.schedule.display ?? row.schedule.kind}</code>{row.tz ? ` · ${row.tz}` : ""} · {sourceText(row.source)}</dd>
          {row.anchor ? <dd>{t("ws.schedules.anchor", { conversation: row.anchor.conversationId, message: row.anchor.messageId.slice(0, 8) })}</dd> : null}
          {status?.lastRun ? <dd>{t("ws.schedules.history")}: {new Date(status.lastRun.occurredAt).toLocaleString(locale)} · {settingsStateText(t, status.lastRun.state)}</dd> : null}</div>; })}</dl> : null}
        <p>{t("ws.schedules.colleagueNote")}</p>{value.schedules.some(isLegacySchedule) ? null : <p>{t("ws.schedules.legacyNote")}</p>}
      </SettingsAdvanced>
      {scheduleEditor ? <SettingsActionDialog closeLabel={t("ws.close")} label={t(scheduleEditor.creating ? "ws.schedules.add" : "ws.schedules.edit")} pending={pending} initialFocus="field" onClose={() => { if (!pending && !busy.current) { setScheduleEditor(null); setRepeatConfirm(false); setNotice(""); } }}><h3>{t(scheduleEditor.creating ? "ws.schedules.add" : "ws.schedules.edit")}</h3><fieldset className="wss-action-fields" disabled={pending}>
        <label>{t("ws.schedules.name")}<input value={scheduleEditor.name} onChange={event => { setScheduleEditor({ ...scheduleEditor, name: event.target.value }); setRepeatConfirm(false); }} /></label>
        {scheduleEditor.creating ? <label>{t("ws.schedules.assignee")}<select value={scheduleEditor.agentId} onChange={event => { setScheduleEditor({ ...scheduleEditor, agentId: event.target.value }); setRepeatConfirm(false); }}>{workspace.agents.filter(agent => agent.state === "active").map(agent => <option key={agent.agentId} value={agent.agentId}>{agent.identity.displayName}</option>)}</select></label> : null}
        <WorkspaceSchedulePicker value={scheduleEditor.picker} onChange={picker => { setScheduleEditor({ ...scheduleEditor, picker }); setRepeatConfirm(false); }} t={t} />
        <label>{t("ws.schedules.task")}<textarea value={scheduleEditor.task} onChange={event => { setScheduleEditor({ ...scheduleEditor, task: event.target.value }); setRepeatConfirm(false); }} /></label>
        {repeatConfirm ? <p role="alert">{t("ws.schedules.repeatConfirm")}</p> : null}</fieldset>
        <SettingsActionResult text={notice ? t(notice) : ""} error /><div className="wsd-card-actions"><button data-settings-cancel disabled={pending} onClick={() => { setScheduleEditor(null); setRepeatConfirm(false); setNotice(""); }}>{t("ws.cancel")}</button><button disabled={pending || scheduleEditor.picker.mode === "unsupported"} onClick={() => void editSchedule(repeatConfirm)}>{t(repeatConfirm ? "ws.schedules.confirmRepeat" : scheduleEditor.creating ? "ws.schedules.create" : "ws.schedules.save")}</button></div></SettingsActionDialog> : null}
      {scheduleDelete ? <SettingsActionDialog closeLabel={t("ws.close")} label={t("ws.schedules.delete")} pending={pending} onClose={() => { if (!pending && !busy.current) { setScheduleDelete(null); setNotice(""); } }}><h3>{t("ws.schedules.deleteConfirm", { name: scheduleDelete.name, workspace: workspace.label })}</h3>
        <SettingsActionResult text={notice ? t(notice) : ""} error /><div className="wsd-card-actions"><button data-settings-cancel disabled={pending} onClick={() => { setScheduleDelete(null); setNotice(""); }}>{t("ws.cancel")}</button><button className="wss-action-danger" disabled={pending} onClick={() => void deleteSchedule()}>{t("ws.schedules.delete")}</button></div></SettingsActionDialog> : null}</>}
    <SettingsActionResult text={value && !editor && !upgrade && !scheduleEditor && !scheduleDelete && notice ? t(notice) : ""} error={!["ws.features.saved", "ws.skills.copySaved", "ws.schedules.saved", "ws.schedules.deleted"].includes(notice)} /></section>;
}
