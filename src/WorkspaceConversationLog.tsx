import { useEffect, useState } from "react";
import type { makeT } from "./i18n";
import type { MessageTimingReport } from "./message-timing";
import type { ConversationDiagnosticRecord, RuntimeStageReport } from "./runtime-stage-events";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import { WorkspaceRuntimeStages } from "./WorkspaceRuntimeStages";

export function WorkspaceConversationLog({ model, report, t, expanded, messageTimings }: {
  model: WorkspaceDevModel; report: RuntimeStageReport; t: ReturnType<typeof makeT>;
  expanded: boolean; messageTimings?: readonly MessageTimingReport[];
}) {
  const persisted = model.supportsConversationDiagnostics();
  const [archive, setArchive] = useState<ConversationDiagnosticRecord | null>();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!persisted) return;
    let active = true;
    const timer = setTimeout(() => { if (active) setSlow(true); }, 1000);
    const settle = (value: ConversationDiagnosticRecord | null) => {
      if (active) setArchive(value);
      clearTimeout(timer);
    };
    void model.readConversationDiagnostic(report).then(settle, () => settle(null));
    return () => { active = false; clearTimeout(timer); };
  }, [model, persisted, report]);
  if (persisted && archive === undefined) return slow ? <p role="status">{t("common.loading")}</p> : null;
  if (persisted && !archive) return <p role="status">{t("ws.trace.noSavedLog")}</p>;

  const record = persisted ? archive : null;
  const visible = record?.stages ?? report;
  const timings = record ? (record.timing ? [record.timing] : []) : messageTimings;
  return <WorkspaceRuntimeStages conversationLog report={{
    ...visible, runtime: { ...visible.runtime, model: null },
    events: visible.events.map(({ targetLabel, ...event }) => ({ ...event, toolName: null })),
  }} t={t} forceVisible expanded={expanded} messageTimings={timings}
    onExport={persisted && archive ? () => model.exportRuntimeDiagnostic(report) : undefined} />;
}
