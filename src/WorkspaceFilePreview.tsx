import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { DocumentTextIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { ShellDialog } from "./WorkspaceShell";
import { nativePreviewSession, registerPreviewCandidate } from "./workspace-file-preview-native";
import { parsePreviewCandidate, parsePreviewReady, parsePreviewRef, previewCandidateName, previewCsvCopy, visiblePreviewText,
  type PreviewAuthority, type PreviewCandidate, type PreviewReady, type PreviewRef } from "./workspace-file-preview";
import "./workspace-file-preview.css";

export interface NativePreviewSession {
  start(referenceId: string): Promise<unknown>;
  close(previewId: string): void;
  cancel?(): void;
  onInvalidated(handler: () => void): () => void;
}
export interface DocumentPreviewSource {
  authority: PreviewAuthority;
  candidate: PreviewCandidate;
  name: string;
  current(): boolean;
  /** A subsequent explicit click may obtain a new, independently projected prf.
   * Never reuse a consumed reference or retry automatically. */
  refresh(): Promise<PreviewCandidate | null>;
}
export const WorkspacePreviewModalContext = createContext<{
  blocked: boolean;
  owner: string | null;
  setVisible(owner: string, visible: boolean): void;
} | null>(null);

interface PreviewView { file: PreviewRef; value: PreviewReady }
type Active = { native: NativePreviewSession; unsubscribe: () => void; previewId?: string };
const column = (index: number) => index < 26 ? String.fromCharCode(65 + index) : "A" + String.fromCharCode(65 + index - 26);

/** Verified source label, no file contents or native registration on render.
 * The native reference is registered only inside the explicit click, and
 * actual consent/metadata/content are native-owned. */
export function WorkspaceFilePreview({ source, locale }: {
  source: DocumentPreviewSource; locale: string;
}) {
  const controller=useContext(WorkspacePreviewModalContext), owner=useId();
  const [view,setView]=useState<PreviewView|null>(null);
  const [windowOpen,setWindowOpen]=useState(false);
  const windowShowing=useRef(false);
  useLayoutEffect(()=>{windowShowing.current=windowOpen;},[windowOpen]);
  const [phase,setPhase]=useState<"idle"|"preparing"|"waiting"|"failed"|"closed">("idle");
  const alive=useRef(false),serial=useRef(0), used=useRef(false), busy=useRef(false);
  const usedIds=useRef(new Set<string>());
  const active=useRef<Active|null>(null), latest=useRef(source), modal=useRef(controller);
  const button=useRef<HTMLButtonElement>(null);
  const key=JSON.stringify([source.authority.scope,source.candidate.referenceId,source.name,locale]);
  const label=(zh:string,en:string,hant:string)=>locale==="zh-Hans"?zh:locale==="zh-Hant"?hant:en;
  const cleanup=()=>{
    serial.current++;
    busy.current=false;
    const operation=active.current;active.current=null;
    if(operation){
      if(operation.previewId)operation.native.close(operation.previewId);
      else operation.native.cancel?.();
      operation.unsubscribe();
    }
  };
  const valid=()=>alive.current && latest.current.current()
    && !modal.current?.blocked && (!modal.current?.owner || modal.current.owner===owner);
  useLayoutEffect(()=>{latest.current=source;modal.current=controller;},[source,controller]);
  useLayoutEffect(()=>{
    alive.current=true;used.current=false;usedIds.current.clear();setView(null);setWindowOpen(false);setPhase("idle");
    return()=>{alive.current=false;cleanup();};
  },[key]); // exact binding/source, not ordinary snapshot identity
  useLayoutEffect(()=>{
    if((busy.current||active.current||view) && (controller?.blocked || !source.current() || (controller?.owner&&controller.owner!==owner))){
      cleanup();setView(null);setWindowOpen(false);setPhase("closed");
    }
  },[controller?.blocked,controller?.owner,owner,source,view]);
  const displayed=view && !controller?.blocked && (!controller?.owner||controller.owner===owner) && source.current() ? view : null;
  const visible=windowOpen?displayed:null;
  const setVisible=controller?.setVisible;
  useLayoutEffect(()=>{
    if(!visible)return;
    setVisible?.(owner,true);
    return()=>setVisible?.(owner,false);
  },[visible,owner,setVisible]);

  const restoreFocus=()=>requestAnimationFrame(()=>{if(button.current?.isConnected)button.current.focus();});
  const clear=(focus:boolean)=>{cleanup();setView(null);setWindowOpen(false);setPhase("closed");if(focus)restoreFocus();};
  const hideWindow=()=>{setWindowOpen(false);restoreFocus();};
  const open=async()=>{
    if(!valid())return;
    if(displayed&&active.current?.previewId===displayed.value.previewId){setWindowOpen(true);return;}
    if(busy.current || active.current)return;
    const captured=latest.current;
    const operation=++serial.current;busy.current=true;setPhase("preparing");
    const current=()=>serial.current===operation && valid() && latest.current.authority.scope===captured.authority.scope;
    try{
      const candidate=parsePreviewCandidate(used.current ? await captured.refresh() : captured.candidate);
      if(!current())return;
      used.current=true;
      if(!candidate || candidate.format!==captured.candidate.format || !captured.authority.formats.includes(candidate.format)
        || usedIds.current.has(candidate.referenceId)||usedIds.current.size>=96){
        setPhase("failed");return;
      }
      usedIds.current.add(candidate.referenceId);
      const file=parsePreviewRef(await registerPreviewCandidate(candidate));
      if(!current())return;
      if(!file || file.referenceId!==candidate.referenceId || file.format!==candidate.format || file.name!==captured.name){
        setPhase("failed");return;
      }
      const native=nativePreviewSession(captured.authority.bindingId,file,locale,current);
      const handle:Active={native,unsubscribe:()=>{}};
      active.current=handle;
      handle.unsubscribe=native.onInvalidated(()=>{
        if(serial.current!==operation || active.current!==handle)return;
        clear(windowShowing.current);
      });
      if(!current()){cleanup();return;}
      setPhase("waiting");
      const next=parsePreviewReady(await native.start(file.referenceId),file.format);
      if(!current()){
        if(next)native.close(next.previewId);
        if(serial.current===operation){cleanup();setPhase("closed");}
        return;
      }
      if(!next){cleanup();setPhase("failed");return;}
      handle.previewId=next.previewId;
      setView({file,value:next});setWindowOpen(true);setPhase("idle");
    }catch{
      if(current()){cleanup();setView(null);setPhase("failed");}
    }finally{if(serial.current===operation)busy.current=false;}
  };
  const name=previewCandidateName(source.candidate,source.name);
  if(!name || !source.authority.formats.includes(source.candidate.format) || !source.current())return null;
  const preparing=phase==="preparing" || phase==="waiting";
  const headerLabel=phase==="closed"||phase==="failed" ? label("重新预览","Preview again","重新預覽") : label("预览","Preview","預覽");
  return <div className="wk-card wsd-document-preview-card" data-hara-file-preview="true">
    <div className="wsd-document-preview-card-head"><DocumentTextIcon aria-hidden="true"/>
      {displayed&&!windowOpen?<button className="wsd-document-preview-name md-file-link" type="button" title={name} onClick={()=>void open()}>{name}</button>:
        <span className="wsd-document-preview-name" title={name}>{name}</span>}
      <small>{source.candidate.format.toUpperCase()}{displayed?" · "+displayed.file.bytes.toLocaleString(locale)+" B":""}</small>
      <button className="hs-btn sec" ref={button} type="button" onClick={()=>void open()}
        disabled={preparing||!!visible||!!controller?.blocked||Boolean(controller?.owner&&controller.owner!==owner)}>{headerLabel}</button></div>
    {phase==="preparing"?<p role="status">{label("正在准备预览…","Preparing preview…","正在準備預覽…")}</p>:null}
    {phase==="waiting"?<p role="status">{label("等你在系统对话框里确认…","Waiting for confirmation in the system dialog…","等你在系統對話框裡確認…")}</p>:null}
    {phase==="failed"?<p role="alert">{label("无法预览此文件。请重新预览。","Could not preview this file. Try again.","無法預覽此檔案。請重新預覽。")}</p>:null}
    {/* This thumbnail is part of the same live native display, never a new
        read. Closing the preview window does not end the lease while it is visible.
        Revocation, view change, expiry or explicit dismissal clears all bytes. */}
    {displayed&&!windowOpen?<div className="wsd-document-preview-thumbnail" data-hara-file-preview="true">
      {displayed.value.content.kind==="md"?<pre>{visiblePreviewText(displayed.value.content.text.split("\n").slice(0,3).map(line=>line.slice(0,240)).join("\n"))}</pre>:
        <table><tbody>{displayed.value.content.rows.slice(0,3).map((row,i)=><tr key={i}>{row.slice(0,5).map((cell,j)=><td key={j}>{visiblePreviewText(cell.display.slice(0,100))}</td>)}</tr>)}</tbody></table>}
      <button className="hs-btn sec" type="button" onClick={()=>clear(true)}>{label("清除预览","Clear preview","清除預覽")}</button>
    </div>:null}
    {visible?<ShellDialog label={visible.file.name} onClose={hideWindow} className="wsd-document-preview-modal" workspaceOverlay={!!controller}>
      <section className="wsd-document-preview-dialog" data-hara-file-preview="true"
        onCopy={event=>{if(visible.value.content.kind==="csv"){event.preventDefault();event.clipboardData.setData("text/plain",previewCsvCopy(visible.value.content.rows));}}}>
        <header><div className="wsd-document-preview-heading"><h2>{visible.file.name}</h2>
          <small>{visible.file.format.toUpperCase()} · {visible.file.bytes.toLocaleString(locale)} B</small></div>
          <button type="button" className="hs-icon" aria-label={label("关闭","Close","關閉")} onClick={hideWindow}><XMarkIcon aria-hidden="true"/></button>
        </header>
        <div className="wsd-document-preview-body">
          {visible.value.content.kind==="md"?<pre className="wsd-document-preview-text" tabIndex={0}>{visiblePreviewText(visible.value.content.text)}</pre>:
            <div className="wsd-document-preview-grid" tabIndex={0}><table aria-label={visible.file.name}>
              <thead><tr><th scope="col">#</th>{Array.from({length:visible.value.content.shownColumns},(_,i)=><th key={i} scope="col">{column(i)}</th>)}</tr></thead>
              <tbody>{visible.value.content.rows.map((row,i)=><tr key={i}><th scope="row">{i+1}</th>{row.map((cell,j)=><td key={j}>{visiblePreviewText(cell.display)}{cell.clipped?"…":""}</td>)}</tr>)}</tbody>
            </table></div>}
        </div>
        <footer>
          {visible.value.content.kind==="md"?<small>{label("仅显示原文，不载入外部内容。","Plain text only. External content is not loaded.","只顯示原文，不載入外部內容。")}</small>:<>
            <div className="wsd-document-preview-limit">
              {visible.value.content.moreRows?<small>{label("只显示前 200 行，更多行没有载入。","Only the first 200 rows are shown. More rows were not loaded.","只顯示前 200 列，更多列沒有載入。")}</small>:
                <small>{label(`共 ${visible.value.content.totalRows} 行`,`${visible.value.content.totalRows} rows`,`共 ${visible.value.content.totalRows} 列`)}</small>}
              {visible.value.content.moreColumns?<small>{label("只显示前 50 列。","Only the first 50 columns are shown.","只顯示前 50 欄。")}</small>:null}
            </div>
            <button className="hs-btn sec" type="button" onClick={()=>{const content=visible.value.content;if(content.kind==="csv")void navigator.clipboard.writeText(previewCsvCopy(content.rows)).catch(()=>{});}}>
              {label("复制为安全文本","Copy as safe text","複製為安全文字")}</button>
          </>}
        </footer>
      </section>
    </ShellDialog>:null}
  </div>;
}
