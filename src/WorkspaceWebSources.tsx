import { createContext, useLayoutEffect, useRef, useState } from "react";
import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { makeT } from "./i18n";
import { parseWebSource, webSourceList, type WebCitationMarker, type WebSearchStep } from "./workspace-web-search";
import "./workspace-web-sources.css";

export const WebCitationContext = createContext<{ text: string; markers: readonly WebCitationMarker[]; focus(n:number):void } | null>(null);
export type SourceFocus = { n:number; serial:number };

export function WorkspaceWebSources({ searches, t, request, current }: {
  searches: readonly WebSearchStep[]; t:ReturnType<typeof makeT>; request:SourceFocus|null; current():boolean;
}) {
  const sources = webSourceList(searches);
  const hidden = searches.reduce((n,step)=>n+(step.hiddenSources??0),0);
  const truncated = searches.some(step=>step.truncated);
  const [all,setAll] = useState(false), [failed,setFailed] = useState<number|null>(null);
  const strip=useRef<HTMLDivElement>(null), latest=useRef(current), live=useRef(true);
  useLayoutEffect(()=>{latest.current=current;},[current]);
  useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;}},[]);
  const handled=useRef<SourceFocus|null>(null);
  useLayoutEffect(()=>{
    if (!request || handled.current===request || !latest.current()) return;
    const target=strip.current?.querySelector<HTMLButtonElement>(`button[data-source-index="${request.n}"]`);
    if (!target) {
      if (!all && sources.some(source=>source.n===request.n)) setAll(true);
      return;
    }
    handled.current=request;
    target.focus();
    target.scrollIntoView?.({block:"nearest",inline:"nearest"});
  },[request,all,sources]);
  if (!sources.length && !hidden && !truncated) return null;
  return <div className="wsd-web-sources" ref={strip} aria-label={t("ws.web.sources")}>
    {sources.length ? <><span>{t("ws.web.sources")}</span><div className="wsd-web-source-list">
      {(all?sources:sources.slice(0,5)).map(source=><button type="button" key={source.n} data-source-index={source.n}
        className="wsd-web-source" title={t("ws.web.openSource",{n:source.n,domain:source.domain})+" · "+source.title+" · "+source.url}
        aria-label={t("ws.web.openSource",{n:source.n,domain:source.domain})}
        onClick={()=>{ const admitted=parseWebSource(source); if(!admitted || !latest.current()) return;
          setFailed(null); void openUrl(admitted.url).catch(()=>{if(live.current&&latest.current()) setFailed(admitted.n);}); }}>
        <span>{source.n}</span><span className="wsd-web-source-text"><strong>{source.domain}</strong>{source.title!==source.domain?<span>{source.title}</span>:null}</span>
        <ArrowTopRightOnSquareIcon aria-hidden="true" /></button>)}
      {sources.length>5?<button type="button" className="wsd-checked-work-more" aria-expanded={all}
        onClick={()=>setAll(v=>!v)}>{t(all?"ws.web.less":"ws.web.more",{n:sources.length-5})}</button>:null}
    </div></>:null}
    {hidden?<span>{t(hidden===1?"ws.web.hiddenOne":"ws.web.hidden",{n:hidden})}</span>:null}
    {truncated?<span>{t("ws.web.truncated")}</span>:null}
    {failed!==null?<span role="alert">{t("ws.web.openFailed",{n:failed})}</span>:null}
  </div>;
}
