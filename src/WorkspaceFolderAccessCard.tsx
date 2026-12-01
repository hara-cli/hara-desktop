import { useEffect, useId, useRef, useState } from "react";
import { open as chooseFolder } from "@tauri-apps/plugin-dialog";
import { FolderReadDisclosure } from "./WorkspaceFolderGrants";
import type { makeT } from "./i18n";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import { validFolderPath, type FolderAccessScope, type FolderDecision, type FolderDecisionResult } from "./workspace-folder-grants";

type T = ReturnType<typeof makeT>;

export function WorkspaceFolderAccessCard({ model, scope, name, t, disabled, locale }: {
  model: WorkspaceDevModel;
  scope: FolderAccessScope;
  name: string;
  t: T;
  disabled: boolean;
  locale: string;
}) {
  const { request } = scope;
  const title = useId(), disclosure = useId();
  const inFlight = useRef(false), mounted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [resolution, setResolution] = useState<FolderDecisionResult | "unknown" | "pickerFailed" | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const locked = resolution !== null && resolution !== "pickerFailed";
  const unverified = request.source.kind === "unverified_context";
  const source = request.source.kind === "user_message" ? "userMessage" : request.source.kind === "folder_picker" ? "folderPicker" : "unverified";

  async function act(decision: FolderDecision) {
    if (disabled || locked || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setResolution(null);
    try {
      let path: string | undefined;
      if (decision === "change_folder") {
        try {
          const value = await chooseFolder({ directory: true, multiple: false, title: t("ws.folderAccess.choose") });
          if (value === null || !mounted.current) return;
          if (!validFolderPath(value)) {
            setResolution("pickerFailed");
            return;
          }
          path = value;
        } catch {
          if (mounted.current) setResolution("pickerFailed");
          return;
        }
      }
      const result = await model.respondFolderAccess(scope, decision, path);
      if (mounted.current) setResolution(result);
      await model.refresh();
    } catch {
      if (mounted.current) setResolution("unknown");
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function refresh() {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const before = model.getSnapshot().workspace;
    try {
      await model.refresh();
      if (mounted.current && resolution === "unknown" && model.getSnapshot().workspace !== before
        && model.folderAccessScope()?.request.id === request.id) setResolution(null);
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const action = (decision: FolderDecision, label: Parameters<T>[0], primary = false) => <button type="button"
    className={primary ? "hs-btn pri" : "hs-btn sec"} data-folder-decision={decision}
    aria-describedby={decision === "allow_task" || decision === "allow_kept" ? disclosure : undefined}
    disabled={disabled || busy || locked} onClick={() => void act(decision)}>{t(label)}</button>;

  return <section className="hs-card hd-folder-request" aria-labelledby={title}>
    <h3 id={title}>{t("ws.folderAccess.title", { name })}</h3>
    <p className="hd-folder-grant-path"><bdi>{request.path}</bdi></p>
    <p>{t("ws.folderAccess.readScope")}</p>
    <p className="hd-inspector-note">{t("ws.folderAccess.memoryOwnerChoice")}</p>
    <p className={unverified ? "hd-folder-request-unverified" : "hd-inspector-note"}>{t(`ws.folderAccess.source.${source}`)}
      {" · "}<time dateTime={request.requestedAt}>{t("ws.folderAccess.requestedAt", {
        time: new Date(request.requestedAt).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }),
      })}</time></p>
    <FolderReadDisclosure id={disclosure} t={t} />
    <div className="hd-folder-request-actions">
      <div>{action("allow_task", "ws.folderAccess.allowTask", true)}{action("allow_kept", "ws.folderAccess.allowKept")}</div>
      <div>{action("change_folder", "ws.folderAccess.choose")}{action("decline", "ws.folderAccess.decline")}</div>
    </div>
    {busy ? <p role="status">{t("ws.folderAccess.working")}</p> : null}
    {resolution ? <p role={resolution === "unknown" || resolution === "unavailable" || resolution === "pickerFailed" ? "alert" : "status"}>
      {t(`ws.folderAccess.result.${resolution}`)}
      {locked ? <> <button type="button" className="hs-btn ghost" disabled={disabled || busy} onClick={() => void refresh()}>
        {t("ws.folderAccess.refresh")}
      </button></> : null}
    </p> : null}
  </section>;
}
