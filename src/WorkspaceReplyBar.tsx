import { LockClosedIcon, NoSymbolIcon, TrashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { redesignText } from "./desktop-redesign-copy";
import type { ReplyReference } from "./workspace-reply-to";
import "./workspace-reply-to.css";

export function WorkspaceReplyBar({ reference, colleague, locale, earlier=false, notLoaded=false, onJump, onCancel }: {
  reference: ReplyReference; colleague: string; locale:string; earlier?:boolean; notLoaded?:boolean; onJump?:()=>void; onCancel?:()=>void;
}) {
  const r=(key:Parameters<typeof redesignText>[1],params:Record<string,string|number>={})=>redesignText(locale,key,params);
  if (reference.state==="unavailable") {
    const Icon=reference.reason==="removed"?TrashIcon:reference.reason==="access_revoked"?LockClosedIcon:NoSymbolIcon;
    return <div className="hd-reply-bar hd-reply-unavailable" role="status"><Icon aria-hidden="true"/>
      <span>{r(reference.reason==="removed"?"quoteRemoved":reference.reason==="access_revoked"?"quoteRevoked":"quoteUnavailable")}</span></div>;
  }
  const author=reference.sourceRole==="user"?r("quoteYou"):colleague;
  const preview=reference.preview+(reference.truncated?"…":"");
  const body=<><span className="hd-reply-author">{onCancel?(reference.sourceRole==="user"?r("quoteReplySelf"):r("quoteReplyTo",{name:author})):author}</span>
    <span className="hd-reply-preview">{preview}</span>
    {earlier||notLoaded?<span className="hd-reply-earlier">{r(earlier?"quoteEarlier":"quoteNotLoaded")}</span>:null}</>;
  return <div className={"hd-reply-bar"+(onCancel?" hd-reply-draft":"")}>
    {onJump && !earlier && !notLoaded?<button type="button" className="hd-reply-jump" aria-label={r("quoteJump",{name:author,preview})} onClick={onJump}>{body}</button>
      :<div className="hd-reply-body">{body}</div>}
    {onCancel?<button type="button" className="hd-message-action hd-reply-cancel" aria-label={r("quoteCancel")} title={r("quoteCancel")} onClick={onCancel}><XMarkIcon/></button>:null}
  </div>;
}
