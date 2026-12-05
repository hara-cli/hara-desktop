import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { openWorkspaceFileLink, registerWorkspaceFileLink } from "./WorkspaceSavedFileLinks";
import type { RuntimeStageReport } from "./runtime-stage-events";
import { previewCandidateName, type PreviewCandidate } from "./workspace-file-preview";
import type { DocumentPreviewSource } from "./WorkspaceFilePreview";
import type { ConversationWork } from "./workspace-chat-work";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import type { FileLinkPreview } from "./workspace-file-links";

export interface WorkspaceWorkReply { report: RuntimeStageReport; historyIndex: number; model?: WorkspaceDevModel }

export function useWorkspaceChatWork(anchor: RefObject<HTMLElement | null>, reply: WorkspaceWorkReply | undefined, text: string, locale: string) {
  const { report, historyIndex, model } = reply ?? {};
  const scope = model?.chatWorkScope() ?? "", fileLinkScope = model?.fileLinkScope() ?? "";
  const documentAuthority=model?.filePreviewAuthority()??null;
  const documentScope=documentAuthority?.scope??"";
  const key = scope && report ? JSON.stringify([scope, fileLinkScope, documentScope, report.attemptId, historyIndex, text]) : "";
  const [loaded, setLoaded] = useState<{ key: string; model: WorkspaceDevModel; value: ConversationWork; candidates:{endSeq:number;candidate:PreviewCandidate}[] }>();
  const [preview, setPreview] = useState<{ key: string; workspace: unknown; label: string; value: FileLinkPreview }>();
  const [failure, setFailure] = useState<string>();
  const [opening, setOpening] = useState(false);
  const live = useRef<{ key: string; model?: WorkspaceDevModel } | undefined>(undefined);
  const pending = useRef(false);
  useLayoutEffect(() => {
    live.current = { key, model };
    setLoaded(current => current?.key === key && current.model === model ? current : undefined);
    setPreview(undefined);
    setFailure(undefined);
    return () => { live.current = undefined; };
  }, [key, model]);
  useEffect(() => {
    const element = anchor.current;
    if (!scope || !element || !model || !report || historyIndex === undefined || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      if (!active || live.current?.key !== key || live.current?.model !== model) return;
      void model.readChatWorkProjection(scope, report, historyIndex, text).then(projection => {
        if (active && live.current?.key === key && live.current?.model === model) setLoaded(projection ? { key, model,value:projection.work,candidates:projection.candidates } : undefined);
      });
    });
    observer.observe(element);
    return () => { active = false; observer.disconnect(); };
  }, [anchor, historyIndex, key, model, report, scope, text]);
  const currentLoaded = loaded?.key === key && loaded.model === model ? loaded : undefined;
  const value=currentLoaded?.value;
  const documents = new Map<number,DocumentPreviewSource>();
  if(documentAuthority&&model&&report&&historyIndex!==undefined&&value&&currentLoaded
     &&model.chatWorkPreviewCurrent(documentScope,scope,report,historyIndex,text)){
    for(const row of currentLoaded.candidates){
      const rel=value.tools.find(tool=>tool.endSeq===row.endSeq)?.ref?.rel;
      const name=previewCandidateName(row.candidate,rel?.split("/").pop()??"");
      if(!name)continue;
      const current=()=>live.current?.key===key&&live.current?.model===model
        &&model.chatWorkPreviewCurrent(documentScope,scope,report,historyIndex,text);
      documents.set(row.endSeq,{authority:documentAuthority,candidate:row.candidate,name,current,async refresh(){
        if(!current())return null;
        const next=await model.readChatWorkProjection(scope,report,historyIndex,text);
        if(!current() || !next)return null;
        const tool=next.work.tools.find(item=>item.endSeq===row.endSeq);
        return tool?.ref && tool.ref.rel===rel && tool.ref.root===value.tools.find(item=>item.endSeq===row.endSeq)?.ref?.root
          ? next.candidates.find(item=>item.endSeq===row.endSeq&&item.candidate.format===row.candidate.format)?.candidate??null:null;
      }});
    }
  }
  const visible = preview?.key === key && preview.workspace === model?.getSnapshot().workspace ? preview : undefined;
  const open = async (endSeq: number, label: string) => {
    if (!model || !value || !report || historyIndex === undefined || !fileLinkScope || pending.current) return;
    const workspace = model.getSnapshot().workspace;
    const current = () => live.current?.key === key && live.current?.model === model && scope === model.chatWorkScope() && fileLinkScope === model.fileLinkScope()
      && workspace === model.getSnapshot().workspace;
    if (!current()) return;
    pending.current = true;
    setOpening(true);
    setFailure(undefined);
    setPreview(undefined);
    try {
      const ref = await model.chatWorkFileReference(scope, report, historyIndex, text, value, endSeq);
      const id = ref && current() ? await registerWorkspaceFileLink(ref) : null;
      const preview = id && current() ? await openWorkspaceFileLink(id, locale) : null;
      if (!current()) return;
      if (preview) setPreview({ key, workspace, label, value: preview });
      else setFailure(key);
    } finally {
      pending.current = false;
      if (live.current !== undefined) setOpening(false);
    }
  };
  return { value, documents, open: fileLinkScope ? open : undefined, opening, failed: failure === key, preview: visible, close: () => setPreview(undefined) };
}
