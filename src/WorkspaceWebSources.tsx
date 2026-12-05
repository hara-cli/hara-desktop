import { createContext, useLayoutEffect, useRef, useState } from "react";
import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { makeT } from "./i18n";
import { parseWebSource, webSourceList, type WebSource, type WebCitationMarker, type WebSearchStep } from "./workspace-web-search";
import "./workspace-web-sources.css";

type T = ReturnType<typeof makeT>;
export const WebCitationContext = createContext<{ text: string; markers: readonly WebCitationMarker[]; focus(n:number):void } | null>(null);
export type SourceFocus = { n:number; serial:number };

function useSourceOpening(current:()=>boolean) {
  const [failed,setFailed]=useState(false);
  const latest=useRef(current), live=useRef(true), sequence=useRef(0);
  useLayoutEffect(()=>{latest.current=current;},[current]);
  useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;}},[]);
  function open(source:WebSource) {
    const admitted=parseWebSource(source);
    if(!admitted || !latest.current()) return;
    const click=++sequence.current;
    setFailed(false);
    void openUrl(admitted.url).catch(()=>{
      if(live.current&&latest.current()&&sequence.current===click) setFailed(true);
    });
  }
  return {open,failed,latest};
}
function SourceButton({source,t,numbered=false,step=false,open}: {
  source:WebSource;t:T;numbered?:boolean;step?:boolean;open(source:WebSource):void;
}) {
  const label=numbered?t("ws.web.openSource",{n:source.n,domain:source.domain}):t("ws.web.openSourceUnnumbered",{domain:source.domain});
  return <button type="button" data-source-index={numbered?source.n:undefined}
    className={step?"wsd-web-step-source":"wsd-web-source"} title={label+" · "+source.title+" · "+source.url}
    aria-label={label} onClick={()=>open(source)}>
    {numbered?<span className="wsd-web-source-number">{source.n}</span>:null}
    <span className="wsd-web-source-text">{source.title!==source.domain?<span>{source.title}</span>:null}<strong>{source.domain}</strong></span>
    <ArrowTopRightOnSquareIcon aria-hidden="true" />
  </button>;
}
function SourceNotes({hidden,truncated,t,failed}: {hidden:number;truncated:boolean;t:T;failed:boolean}) {
  return <>
    {truncated?<span>{t("ws.web.truncated")}</span>:null}
    {hidden?<span>{t(hidden===1?"ws.web.hiddenOne":"ws.web.hidden",{n:hidden})}</span>:null}
    {failed?<span role="alert">{t("ws.web.openFailed")}</span>:null}
  </>;
}

/** The source provenance stays attached to its verified search step, even if another step cites the same URL. */
export function WorkspaceWebStepSources({step,t,current}:{step:WebSearchStep;t:T;current():boolean}) {
  const opening=useSourceOpening(current);
  if(!step.sources.length&&!step.hiddenSources&&!step.truncated) return null;
  return <div className="wsd-web-step-sources">
    {step.sources.map(source=><SourceButton key={source.n} source={source} t={t} step open={opening.open}/>)}
    <SourceNotes hidden={step.hiddenSources??0} truncated={step.truncated===true} t={t} failed={opening.failed}/>
  </div>;
}

export function WorkspaceWebSources({ searches, t, request, current, numbered=false }: {
  searches: readonly WebSearchStep[]; t:T; request:SourceFocus|null; current():boolean; numbered?: boolean;
}) {
  const sources = webSourceList(searches);
  const hidden = searches.reduce((n,step)=>n+(step.hiddenSources??0),0);
  const truncated = searches.some(step=>step.truncated);
  const [all,setAll] = useState(false);
  const strip=useRef<HTMLDivElement>(null), handled=useRef<SourceFocus|null>(null);
  const opening=useSourceOpening(current);
  useLayoutEffect(()=>{
    if (!numbered || !request || handled.current===request || !opening.latest.current()) return;
    const target=strip.current?.querySelector<HTMLButtonElement>(`button[data-source-index="${request.n}"]`);
    if (!target) {
      if (!all && sources.some(source=>source.n===request.n)) setAll(true);
      return;
    }
    handled.current=request;
    target.focus();
    target.scrollIntoView?.({block:"nearest",inline:"nearest"});
  },[request,all,sources,numbered,opening.latest]);
  if (!sources.length && !hidden && !truncated) return null;
  return <div className="wsd-web-sources" ref={strip} aria-label={t("ws.web.sources")}>
    {sources.length ? <><span>{t("ws.web.sources")}</span><div className="wsd-web-source-list">
      {(all?sources:sources.slice(0,5)).map(source=><SourceButton key={source.n} source={source} t={t} numbered={numbered} open={opening.open}/>)}
      {sources.length>5?<button type="button" className="wsd-checked-work-more" aria-expanded={all}
        onClick={()=>setAll(v=>!v)}>{t(all?"ws.web.less":"ws.web.more",{n:sources.length-5})}</button>:null}
    </div></>:null}
    <SourceNotes hidden={hidden} truncated={truncated} t={t} failed={opening.failed}/>
  </div>;
}
