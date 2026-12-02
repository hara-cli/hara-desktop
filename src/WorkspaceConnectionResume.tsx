import { useRef, useState } from "react";
import { SettingsActionDialog, SettingsActionResult } from "./SettingsActionDialog";
import type { makeT } from "./i18n";
import { connectionProbeKey, connectionProbeScope } from "./workspace-connection-probe";
import type { WorkspaceDevModel, WorkspaceDevSnapshot } from "./workspace-dev-state";
import { connectionRecoveryRun } from "./workspace-resume";

export function WorkspaceConnectionResume({ model, captured, current, disabled, t, onClose, onSettings }: {
  model: WorkspaceDevModel; captured: WorkspaceDevSnapshot; current: WorkspaceDevSnapshot; disabled: boolean;
  t: ReturnType<typeof makeT>; onClose(): void; onSettings(): void;
}) {
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const fence = useRef(false);
  const original = connectionRecoveryRun(captured.conversation);
  const recovery = connectionRecoveryRun(current.conversation);
  const originalScope = selected ? connectionProbeScope(captured, selected) : null;
  const target = selected ? connectionProbeScope(current, selected) : null;
  const fresh = original && recovery?.runId === original.runId
    && current.conversation.sessionId === captured.conversation.sessionId
    && current.conversation.revision === captured.conversation.revision
    && current.connections.revision === captured.connections.revision;
  const rows = captured.connections.connections.filter(row => row.keyState !== "invalid"
    && connectionProbeScope(captured, row.id));
  const confirm = async () => {
    if (fence.current || disabled || !fresh || !target || !originalScope || connectionProbeKey(target) !== connectionProbeKey(originalScope)) return;
    fence.current = true;
    setSaving(true);
    setFailed(false);
    try {
      await model.resumeWithConnection(captured, target);
      if (!model.getSnapshot().error) onClose();
      else setFailed(true);
    } catch { setFailed(true); }
    finally { fence.current = false; setSaving(false); }
  };
  return <SettingsActionDialog label={t("ws.connections.resumeTitle")} closeLabel={t("ws.close")} pending={saving} onClose={onClose}>
    <h3>{t("ws.connections.resumeTitle")}</h3>
    <p>{t("ws.connections.resumeScope")}</p>
    {fresh && rows.length ? <label>{t("ws.connections.replacement")} <select value={selected} disabled={disabled || saving} onChange={event => setSelected(event.target.value)}>
      <option value="">{t("ws.connections.chooseReplacement")}</option>
      {rows.map(row => <option key={row.id} value={row.id}>{row.id === original?.connectionId ? t("ws.connections.resumeUpdatedOriginal", { name: row.label }) : row.label}</option>)}
    </select></label> : <p>{t(fresh ? "ws.connections.resumeNoReplacement" : "ws.connections.resumeStale")}</p>}
    <SettingsActionResult text={failed ? t("ws.connections.resumeFailed") : ""} error />
    <div className="wsd-card-actions">
      <button type="button" data-settings-cancel disabled={saving} onClick={onClose}>{t("ws.cancel")}</button>
      {fresh && rows.length ? <button type="button" className="wsd-primary" disabled={disabled || saving || !target}
        onClick={() => void confirm()}>{t("ws.connections.resumeConfirm")}</button>
        : fresh ? <button type="button" disabled={disabled || saving} onClick={onSettings}>{t("ws.connections.title")}</button> : null}
    </div>
  </SettingsActionDialog>;
}
