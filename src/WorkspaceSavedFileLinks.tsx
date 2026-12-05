import { splitPreviewReferences } from "./workspace-file-preview";
import { invoke } from "@tauri-apps/api/core";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Md } from "./markdown";
import { ShellDialog } from "./WorkspaceShell";
import type { makeT } from "./i18n";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import type { WorkspaceMediaAccess } from "./workspace-media";
import { fileLinkPreview, opaqueFileLinkId, type FileLinkPreview, type FileLinkReference, type SavedFileLinkSource } from "./workspace-file-links";
import "./workspace-file-links.css";

type Link = FileLinkReference & { id: string };
let queue: Promise<void> = Promise.resolve();
let queued = 0;
function scheduleMetadata(run: () => Promise<void>) {
  if (queued >= 96) return;
  queued++;
  queue = queue.then(run).catch(() => {}).finally(() => { queued--; });
}

export async function registerWorkspaceFileLink(referenceId: string): Promise<string | null> {
  if (!opaqueFileLinkId(referenceId)) return null;
  const native = await invoke<{ linkId?: unknown } | null>("workspace_file_link", {
    request: { action: "register", id: referenceId },
  }).catch(() => null);
  return opaqueFileLinkId(native?.linkId) ? native.linkId : null;
}

export async function openWorkspaceFileLink(id: string, locale: string): Promise<FileLinkPreview | null> {
  if (!opaqueFileLinkId(id)) return null;
  return fileLinkPreview(await invoke("workspace_file_link", { request: { action: "open", id, locale } }).catch(() => null));
}

export function WorkspaceFileLinkPreview({ label, value, t, onClose }: {
  label: string; value: FileLinkPreview; t: ReturnType<typeof makeT>; onClose(): void;
}) {
  return <ShellDialog label={label} onClose={onClose} dismissOnBackdrop>
    <button type="button" className="hs-icon wsd-close" aria-label={t("ws.close")} onClick={onClose}><XMarkIcon className="hico" /></button>
    <h2>{label}</h2>
    <div className="wsd-file-link-preview" tabIndex={0}>
      {value.text.split("\n").slice(0, 201).map((line, index) => <div key={index}><small aria-hidden="true">{value.firstLine + index}</small><code>{line}</code></div>)}
    </div>
  </ShellDialog>;
}

export function WorkspaceSavedFileLinks({ model, source, text, media, locale, t }: {
  model: WorkspaceDevModel; source: SavedFileLinkSource; text: string; media?: WorkspaceMediaAccess; locale: string; t: ReturnType<typeof makeT>;
}) {
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  const workspace = snapshot.workspace;
  const scope = model.fileLinkScope();
  const { digest, historyIndex } = source;
  const container = useRef<HTMLDivElement>(null);
  const [links, setLinks] = useState<{ scope: string; digest: string; rows: Link[] }>();
  const [preview, setPreview] = useState<{ workspace: typeof workspace; scope: string; value: FileLinkPreview; label: string }>();
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!scope || !container.current || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const current = () => active && model.fileLinkScope() === scope;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      scheduleMetadata(async () => {
        if (!current()) return;
        const candidates = splitPreviewReferences(await model.fileLinkReferences(scope, { historyIndex, digest }, text), text, model.filePreviewNegotiated()).references;
        const rows: Link[] = [];
        for (const candidate of candidates) {
          if (!current()) return;
          const id = await registerWorkspaceFileLink(candidate.referenceId);
          if (id) rows.push({ ...candidate, id });
        }
        if (current()) setLinks({ scope, digest, rows });
      });
    });
    observer.observe(container.current);
    return () => { active = false; observer.disconnect(); };
  }, [model, scope, historyIndex, digest, text]);

  const { rendered, markedText } = useMemo(() => {
    if (links?.scope !== scope || links.digest !== digest) return { rendered: undefined, markedText: text };
    const rendered = links.rows.map(link => ({ id: link.id, start: link.start, end: link.end, label: text.slice(link.start, link.end),
      marker: `HARAP2FILE${link.id.replace(/-/g, "")}MARKER` }));
    if (rendered.some(link => text.includes(link.marker))) return { rendered: undefined, markedText: text };
    let markedText = "", end = 0;
    for (const [index, link] of links.rows.entries()) {
      markedText += text.slice(end, link.start) + rendered[index].marker;
      end = link.end;
    }
    return { rendered, markedText: markedText + text.slice(end) };
  }, [scope, digest, text, links]);
  const open = async (id: string) => {
    const link = rendered?.find(row => row.id === id);
    if (!link || pending.current || model.fileLinkScope() !== scope) return;
    pending.current = true;
    setFailed(false); setPreview(undefined);
    try {
      const result = await openWorkspaceFileLink(id, locale);
      if (!alive.current || model.fileLinkScope() !== scope || model.getSnapshot().workspace !== workspace) return;
      if (result) setPreview({ workspace, scope, value: result, label: link.label.split("/").pop() ?? "" });
      else setFailed(true);
    } finally {
      pending.current = false;
      if (alive.current) setLinks(current => current?.scope === scope ? { ...current, rows: current.rows.filter(row => row.id !== id) } : current);
    }
  };
  const visible = preview?.scope === scope && preview.workspace === workspace ? preview : undefined;
  useEffect(() => { if (!visible && preview) setPreview(undefined); }, [visible, preview]);
  return <div ref={container}>
    <Md rich text={markedText} media={media} locale={locale} fileLinks={rendered} onFileLink={id => void open(id)} mediaUnavailableLabel={t("ws.media.unavailable")}
      copyCodeLabel={t("copyCode")} copiedLabel={t("taskCopied")} copyFailedLabel={t("copyFailed")} />
    {failed ? <p role="status">{t("ws.media.unavailable")}</p> : null}
    {visible ? <WorkspaceFileLinkPreview label={visible.label} value={visible.value} t={t} onClose={() => setPreview(undefined)} /> : null}
  </div>;
}
