import type { ReactNode } from "react";
import { makeT } from "./i18n";
import { useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { copyTextToClipboard } from "./clipboard";
import { redesignText } from "./desktop-redesign-copy";
import { taskStatus } from "./workspace-shell-state";
import { workspaceMessageText } from "./workspace-settings-copy";
import type { WorkspaceDevAgent, WorkspaceDevSnapshot, WorkspaceFeatureView } from "./workspace-dev-state";

type Props = { agent: WorkspaceDevAgent; workspace: WorkspaceDevSnapshot; features: WorkspaceFeatureView | null;
  locale: "en" | "zh-Hans" | "zh-Hant"; supported: boolean; error: string; onRefresh(): void };
export function scopedInspectorFeatures(workspace: WorkspaceDevSnapshot, features: WorkspaceFeatureView | null) {
  return features?.workspaceId === workspace.workspaceId ? features : null;
}
function FeatureNotice({ locale, supported, features, error, onRefresh }: Pick<Props, "locale" | "supported" | "features" | "error" | "onRefresh">) {
  const t = makeT(locale), r = (key: Parameters<typeof redesignText>[1]) => redesignText(locale, key);
  if (!supported) return <p role="status">{r("inspectorDataUnavailable")}</p>;
  if (error) return <p role="alert">{workspaceMessageText(t, error)} <button type="button" className="hs-btn sec" onClick={onRefresh}>{r("retry")}</button></p>;
  return features ? null : <p role="status">{r("loading")}</p>;
}
export function WorkspaceInspectorActivity({ agent, workspace, features: input, locale, supported, error, onRefresh, onSchedules }: Props & { onSchedules(): void }) {
  const t = makeT(locale), r = (key: Parameters<typeof redesignText>[1]) => redesignText(locale, key);
  const features = scopedInspectorFeatures(workspace, input), selected = workspace.selectedAgentId === agent.agentId;
  const conversation = selected ? workspace.conversation : undefined;
  const schedules = features?.schedules.filter(row => row.agentId === agent.agentId) ?? [];
  const state = conversation?.taskState ?? conversation?.state;
  const idle = state === "idle", status = taskStatus(state);
  const readScope = conversation?.taskId ? conversation.readScope : agent.readScope;
  return <>
    <section className="hd-inspector-section" aria-label={r("inspectorCurrentTask")}><h3>{r("inspectorCurrentTask")}</h3>
      <p className="hd-inspector-state" role="status">{idle ? r("inspectorIdle") : state === "failed" ? t("ws.schedules.failed") : t(`ws.tasks.status.${status}`)}</p>
      {conversation?.taskId && conversation.objective ? <p className="hd-inspector-objective">{conversation.objective}</p> : null}
      <dl><dt>{t("ws.colleague.manage.runtime")}</dt><dd>{agent.runtime.label}</dd>
        {readScope === "not_narrowed" ? <><dt>{t("ws.permissions.readScope")}</dt><dd>{t("ws.permissions.readScopeNotNarrowed")}</dd></> : null}
        <dt>{r("inspectorLocation")}</dt><dd>{r("inspectorLocationUnknown")}</dd></dl>
    </section>
    {agent.kind === "colleague" ? <section className="hd-inspector-section" aria-label={r("schedules")}><h3>{r("schedules")}{supported && features && !error ? <small>{schedules.length}</small> : null}</h3>
      <FeatureNotice locale={locale} supported={supported} features={features} error={error} onRefresh={onRefresh} />
      {supported && features && !error ? schedules.length ? <ul className="hd-inspector-list">{schedules.map(row => {
        const next = features.scheduler?.schedules.find(item => item.id === row.id)?.nextRunAt;
        return <li key={row.id}><strong>{row.name}</strong><span>{r(row.enabled ? "inspectorEnabled" : "inspectorPaused")}</span><small>{row.schedule.display ?? row.schedule.expr ?? (row.schedule.runAt ? new Date(row.schedule.runAt).toLocaleString(locale) : r("inspectorTimingUnknown"))}{row.tz ? ` · ${row.tz}` : ""}</small>
          {typeof next === "number" && Number.isFinite(next) ? <small>{t("ws.colleague.manage.next")} · {new Date(next).toLocaleString(locale)}</small> : null}</li>;
      })}</ul> : <p>{t("ws.colleague.manage.schedulesEmpty", { name: agent.identity.displayName })}</p> : null}
      {supported ? <button type="button" className="hs-btn sec" onClick={onSchedules}>{r("inspectorManageSchedules")}</button> : null}
    </section> : null}
  </>;
}
function InternalFolderLocations({ home, t }: {
  home: NonNullable<WorkspaceDevSnapshot["colleagueHome"]>;
  t: ReturnType<typeof makeT>;
}) {
  const [message, setMessage] = useState<{ key: "ws.localFolders.copied" | "ws.localFolders.copyFailed" | "ws.localFolders.showFailed"; error: boolean } | null>(null);
  const rows = [{ key: "ws.localFolders.working" as const, path: home.path, available: home.available },
    ...(home.legacyPath && home.legacyPath !== home.path
      ? [{ key: "ws.localFolders.related" as const, path: home.legacyPath, available: true }] : [])];
  return <details className="hd-manage-section hd-internal-folder-locations">
    <summary>{t("ws.localFolders.advanced")}</summary>
    <ul className="hd-folder-location-list">{rows.map(row => <li key={row.key}>
      <strong>{t(row.key)}</strong><code>{row.path}</code>
      <div className="hd-folder-location-actions">
        <button type="button" className="hs-btn ghost" disabled={!row.available} onClick={() => {
          setMessage(null);
          void revealItemInDir(row.path).catch(() => setMessage({ key: "ws.localFolders.showFailed", error: true }));
        }}>{t("ws.localFolders.show")}</button>
        <button type="button" className="hs-btn ghost" onClick={() => {
          void copyTextToClipboard(row.path).then(ok => setMessage({ key: ok ? "ws.localFolders.copied" : "ws.localFolders.copyFailed", error: !ok }));
        }}>{t("ws.localFolders.copy")}</button>
      </div>
    </li>)}</ul>
    {message ? <p role={message.error ? "alert" : "status"}>{t(message.key)}</p> : null}
  </details>;
}

export function WorkspaceInspectorResources({ agent, workspace, features: input, locale, supported, error, onRefresh, folderGrants }: Props & { folderGrants?: ReactNode }) {
  const t = makeT(locale), r = (key: Parameters<typeof redesignText>[1]) => redesignText(locale, key);
  const home = agent.kind === "colleague" && workspace.selectedAgentId === agent.agentId ? workspace.colleagueHome : undefined;
  const features = scopedInspectorFeatures(workspace, input);
  return <>
    {folderGrants}
    {home ? <section className="hd-inspector-section" aria-label={t("ws.localFolders.title")}>
      {!folderGrants ? <h3>{t("ws.localFolders.title")}</h3> : null}
      {home.created && !home.available ? <p role="alert">{r("folderUnavailable")}</p> : null}
      <InternalFolderLocations home={home} t={t} />
    </section> : null}
    <section className="hd-inspector-section" aria-label={r("inspectorSkills")}><h3>{r("inspectorSkills")}</h3>
      <FeatureNotice locale={locale} supported={supported} features={features} error={error} onRefresh={onRefresh} />
      {supported && features && !error ? features.skills.length ? <ul className="hd-inspector-list">{features.skills.map(skill => <li key={skill.id}><strong>{skill.id}</strong><span>{r(skill.enabled ? "inspectorEnabled" : "inspectorDisabled")}</span><p>{skill.description}</p><small>{t(skill.source === "private" ? "ws.skills.private" : "ws.skills.global")}</small></li>)}</ul> : <p>{t("ws.skills.empty")}</p> : null}
    </section>
    <section className="hd-inspector-section" aria-label={r("memory")}><h3>{r("memory")}</h3><p>{home?.memoryScope === "private" ? r("privateMemory") : r("inspectorMemoryUnknown")}</p><p className="hd-inspector-note">{r("inspectorMemoryUnavailable")}</p></section>
  </>;
}
