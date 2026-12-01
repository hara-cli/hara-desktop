import { useCallback, useEffect, useId, useRef, useState } from "react";
import { open as chooseFolder } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { copyTextToClipboard } from "./clipboard";
import { makeT, type Key } from "./i18n";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import { validFolderPath, type FolderGrant, type FolderGrantChange, type FolderGrantScope, type FolderGrantView } from "./workspace-folder-grants";

export function FolderReadDisclosure({ id, t }: { id: string; t: ReturnType<typeof makeT> }) {
  return <p id={id} className="hd-folder-read-disclosure">{t("ws.folderGrants.disclosure")}</p>;
}

export function WorkspaceFolderGrants({ model, scope, canAdd, disabled, refreshKey, locale }: {
  model: WorkspaceDevModel;
  scope: FolderGrantScope;
  canAdd: boolean;
  disabled: boolean;
  refreshKey: string;
  locale: "en" | "zh-Hans" | "zh-Hant";
}) {
  const t = makeT(locale);
  const [list, setList] = useState<FolderGrantView | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Key | "">("");
  const [error, setError] = useState<Key | "">("");
  const [menu, setMenu] = useState<string | null>(null);
  const [removing, setRemoving] = useState<FolderGrant | null>(null);
  const disclosure = useId();
  const flight = useRef(false), alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const { workspaceId, resourceGeneration, agentId, agentEpoch, viewEpoch } = scope;
  const request = useCallback((change?: FolderGrantChange) => model.folderGrants(
    { workspaceId, resourceGeneration, agentId, agentEpoch, viewEpoch }, change),
    [model, workspaceId, resourceGeneration, agentId, agentEpoch, viewEpoch]);
  const refresh = useCallback(async () => {
    if (flight.current || disabled) return;
    flight.current = true;
    setBusy(true); setError(""); setNotice("");
    try { setList(await request()); }
    catch { setList(null); setError("ws.folderGrants.readFailed"); }
    finally { flight.current = false; setBusy(false); }
  }, [request, disabled]);
  const loadedKey = useRef("");
  useEffect(() => {
    if (busy || disabled || loadedKey.current === refreshKey) return;
    loadedKey.current = refreshKey;
    void refresh();
  }, [refresh, refreshKey, busy, disabled]);

  async function change(build: () => Promise<FolderGrantChange | undefined>, success: Key) {
    if (flight.current || !list || disabled) return;
    flight.current = true;
    setBusy(true); setError(""); setNotice("");
    let submitted = false;
    try {
      const intent = await build();
      if (!intent || !alive.current) return;
      submitted = true;
      setList(await request(intent));
      setNotice(success);
    } catch {
      if (submitted) {
        setError("ws.folderGrants.saveUnknown");
        setList(null);
      } else setError("ws.folderGrants.pickerFailed");
    } finally { flight.current = false; setBusy(false); }
  }

  function add() {
    if (!list || !canAdd) return;
    void change(async () => {
      const path = await chooseFolder({ directory: true, multiple: false, title: t("ws.folderGrants.add") });
      if (path === null) return undefined;
      if (!validFolderPath(path)) throw new Error("Invalid folder selection");
      return { kind: "register", path, revision: list.revision };
    }, "ws.folderGrants.added");
  }

  const pathActions = (path: string, reveal: boolean) => <div className="hd-folder-grant-actions">
    {reveal ? <button type="button" className="hs-btn ghost" onClick={() => {
      setNotice(""); setError("");
      void revealItemInDir(path).catch(() => setError("ws.folderGrants.revealFailed"));
    }}>{t("ws.folderGrants.reveal")}</button> : null}
    <button type="button" className="hs-btn ghost" onClick={() => {
      setNotice(""); setError("");
      void copyTextToClipboard(path).then(ok => ok ? setNotice("ws.folderGrants.copied") : setError("ws.folderGrants.copyFailed"));
    }}>{t("ws.folderGrants.copy")}</button>
  </div>;
  const rows = list?.grants.slice().sort((left, right) => Number(left.status === "ready") - Number(right.status === "ready"));
  return <section className="hd-inspector-section hd-folder-grants" aria-label={t("ws.folderGrants.title")}>
    <h3>{t("ws.folderGrants.title")}</h3>
    {canAdd ? <div className="hd-folder-grant-entry">
      <p className="hd-inspector-note">{t("ws.folderGrants.readOnlyNote")}</p>
      <p className="hd-inspector-note">{t("ws.folderGrants.memoryOwnerChoice")}</p>
      <FolderReadDisclosure id={disclosure} t={t} />
      <button type="button" className="hs-btn pri" aria-describedby={disclosure} onClick={add}
        disabled={disabled || busy || !list || Boolean(removing)}>{t("ws.folderGrants.add")}</button>
    </div> : null}
    {error ? <p role="alert">{t(error)} {!list ? <button type="button" className="hs-btn sec" onClick={() => void refresh()} disabled={disabled || busy}>{t("ws.action.retry")}</button> : null}</p> : null}
    {notice ? <p role="status">{t(notice)}</p> : null}
    {busy && !list ? <p role="status">{t("ws.folderGrants.loading")}</p> : null}
    {rows?.length === 0 ? <p>{t("ws.folderGrants.empty")}</p> : null}
    {rows?.length ? <ul className="hd-folder-grant-list">{rows.map(row => <li key={row.id}>
      <div className="hd-folder-grant-row"><div>
        <strong title={row.path}>{row.path.split("/").pop() || row.path}</strong>
        <p className="hd-folder-grant-path">{row.path}</p>
        <small>{t("ws.folderGrants.readOnly")} · {t(row.lifetime === "task" ? "ws.folderGrants.thisTask" : "ws.folderGrants.kept")} · {t(row.source === "manual" ? "ws.folderGrants.manual" : "ws.folderGrants.request")} · {new Date(row.createdAt).toLocaleString(locale)}</small>
        {row.status === "unavailable" ? <p role="status">{t("ws.folderGrants.unavailable")}</p> : null}
      </div><button type="button" className="hs-icon" aria-expanded={menu === row.id} aria-label={t("ws.folderGrants.actions")} onClick={() => setMenu(menu === row.id ? null : row.id)} disabled={disabled || busy || Boolean(removing)}>⋯</button></div>
      {menu === row.id ? <div className="hd-folder-grant-actions">
        {pathActions(row.path, row.status === "ready")}
        <button type="button" className="hs-btn sec" onClick={() => { setMenu(null); setRemoving(row); }}>{t("ws.folderGrants.remove")}</button>
      </div> : null}
      {removing?.id === row.id ? <div className="hd-folder-grant-confirm" role="group" aria-label={t("ws.folderGrants.remove")}>
        <p>{t("ws.folderGrants.confirmRemove")}</p><div className="hd-folder-grant-actions">
          <button type="button" className="hs-btn sec" autoFocus onClick={() => setRemoving(null)}>{t("ws.folderGrants.cancel")}</button>
          <button type="button" className="hs-btn sec" onClick={() => {
            const revision = list?.revision;
            setRemoving(null);
            if (revision !== undefined) void change(async () => ({ kind: "remove", grantId: row.id, revision }), "ws.folderGrants.removed");
          }}>{t("ws.folderGrants.remove")}</button>
        </div>
      </div> : null}
    </li>)}</ul> : null}
  </section>;
}
