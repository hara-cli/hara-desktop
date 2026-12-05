import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { redesignText } from "./desktop-redesign-copy";
import { Avatar } from "./WorkspaceShell";
import { WorkspaceReplyBar } from "./WorkspaceReplyBar";
import type { ReplyReference } from "./workspace-reply-to";
import { MessageActions } from "./MessageActions";
import { WebCitationContext, WorkspaceWebSources, type SourceFocus } from "./WorkspaceWebSources";
import { WorkspaceFilePreview } from "./WorkspaceFilePreview";
import { WorkspaceCheckedWork } from "./WorkspaceCheckedWork";
import { WorkspaceSubtasksCard } from "./WorkspaceSubtasksCard";
import type { SubtaskColleagueStatus } from "./workspace-chat-subtasks";
import { WorkspaceCommandCard } from "./WorkspaceCommandCard";
import { WorkspaceChangeCard } from "./WorkspaceChangeCard";
import { WorkspaceFileLinkPreview } from "./WorkspaceSavedFileLinks";
import { useWorkspaceChatWork, type WorkspaceWorkReply } from "./use-workspace-chat-work";
import { messageShortRole } from "./conversation-message-layout";
import type { WorkspaceDevAgent } from "./workspace-dev-state";
import type { makeT } from "./i18n";
import "./workspace-rich-markdown.css";

export function WorkspaceMessage({ text, user = false, continuation = false, showAuthor = false, agent, agents, colleagueStatuses, locale, children, documentCards, work, t, onReply, onSelectAgent, onViewLog, collapseLong = false, historical = false, replyReference, replyEarlier, replyNotLoaded, onReplyJump, replyMessageId, replyHighlight, quoteAction }: {
  text: string; user?: boolean; continuation?: boolean; showAuthor?: boolean; agent?: WorkspaceDevAgent; agents?: readonly WorkspaceDevAgent[]; colleagueStatuses?: ReadonlyMap<string, SubtaskColleagueStatus>; locale: string; children: ReactNode; documentCards?: ReactNode; work?: WorkspaceWorkReply;
  t: ReturnType<typeof makeT>; onReply?: () => void; onSelectAgent?: (agentId: string) => void; onViewLog?: () => void; collapseLong?: boolean; historical?: boolean;
  replyReference?: ReplyReference; replyEarlier?:boolean; replyNotLoaded?:boolean; onReplyJump?:()=>void; replyMessageId?:string; replyHighlight?:boolean; quoteAction?:"ready"|"too_long";
}) {
  const article = useRef<HTMLElement>(null);
  const workView = useWorkspaceChatWork(article, work, text, locale);
  const scope = work?.model?.chatWorkScope() ?? "";
  const [sourceFocus, setSourceFocus] = useState<{ scope:string; attempt:string; request:SourceFocus }|null>(null);
  const serial = useRef(0);
  const currentSources = () => !!scope && work?.model?.chatWorkScope() === scope;
  const citations = workView.value?.webCitationMarkers;
  const focusSource = (n:number) => { if (currentSources() && workView.value) { setExpanded(true); setSourceFocus({scope,attempt:workView.value.attemptId,request:{n,serial:++serial.current}}); } };
  const body = useRef<HTMLDivElement>(null), role = messageShortRole(agent?.identity);
  const viewport = useRef<HTMLDivElement>(null), id = useId();
  const [expanded, setExpanded] = useState(false), [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const node = body.current;
    if (!collapseLong || !node) return;
    const measure = () => setLong(node.offsetHeight > 320);
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [collapseLong, text]);
  const foldable = collapseLong && long;
  const folded = foldable && !expanded;
  return <article ref={article} data-reply-message-id={replyMessageId} tabIndex={replyMessageId?-1:undefined} aria-label={user ? redesignText(locale, "yourMessage") : redesignText(locale, "messageFrom", { name: agent?.identity.displayName ?? "Hara" })} className={`wsd-message-group hd-chat-message${user ? " is-user" : " is-agent"}${continuation ? " cont" : ""}${showAuthor ? " has-author" : " is-direct"}${replyHighlight?" hd-reply-highlight":""}`}>
    {showAuthor && !user && !continuation ? <div className="hs-who">{agent?.identity.displayName ?? "Hara"}{role ? <span className="hd-message-role"> · {role}</span> : null}</div> : null}
    <div className={`hs-msg${user ? " me" : ""} wsd-message${user ? " is-user" : " is-agent"}${continuation ? " cont" : ""}`}>
      {showAuthor && !user ? <Avatar agent={agent} /> : null}
      <div className="hd-message-body">
        {replyReference?<WorkspaceReplyBar reference={replyReference} colleague={agent?.identity.displayName??"Hara"} locale={locale} earlier={replyEarlier} notLoaded={replyNotLoaded} onJump={onReplyJump}/>:null}
        {work ? <WorkspaceCheckedWork key={work.report.attemptId} report={work.report} t={t} details={workView.value?.tools} commands={workView.value?.commands} webSearches={workView.value?.webSearches} currentWeb={currentSources}
          openFile={workView.open} opening={workView.opening} documentPreviews={workView.documents}
          renderDocument={source=><WorkspaceFilePreview key={JSON.stringify([source.authority.scope,source.candidate.referenceId])} source={source} locale={locale}/>} /> : null}
        {workView.value?.subtasks?.length && currentSources() ? <WorkspaceSubtasksCard key={`${scope}:subtasks:${workView.value.attemptId}`}
          subtasks={workView.value.subtasks} moreSubtasks={workView.value.moreSubtasks} historical={historical} agents={agents} colleagueStatuses={colleagueStatuses}
          currentScope={currentSources} onSelectAgent={onSelectAgent} onViewLog={onViewLog} t={t} /> : null}
        {workView.failed ? <p role="status">{t("ws.media.unavailable")}</p> : null}
        {workView.preview ? <WorkspaceFileLinkPreview label={workView.preview.label} value={workView.preview.value} t={t} onClose={workView.close} /> : null}
        <div ref={viewport} id={id} className={"md-message-viewport" + (folded ? " md-message-folded" : "")} onFocusCapture={event => {
          if (folded && event.target instanceof HTMLElement
            && event.target.getBoundingClientRect().bottom > (viewport.current?.getBoundingClientRect().bottom ?? Infinity)) setExpanded(true);
        }}><div ref={body} className="hs-bub wsd-bubble"><WebCitationContext.Provider value={citations?.length && currentSources() ? {text,markers:citations,focus:focusSource} : null}>{children}</WebCitationContext.Provider></div></div>
        {foldable ? <button type="button" className="md-rich-toggle md-message-toggle" aria-controls={id} aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}>{t(expanded ? "ws.rich.collapse" : "ws.rich.expandMessage")}</button> : null}
        {documentCards}
        {workView.value?.webSearches && currentSources() ? <WorkspaceWebSources key={scope+workView.value.attemptId}
          searches={workView.value.webSearches} t={t} current={currentSources} numbered={Boolean(citations?.length)}
          request={sourceFocus?.scope===scope && sourceFocus.attempt===workView.value.attemptId ? sourceFocus.request : null} /> : null}
        {workView.value?.commands?.map(command => <WorkspaceCommandCard key={`${workView.value?.attemptId}:${command.startSeq}`} command={command} t={t} />)}
        {workView.value?.changeSet ? <WorkspaceChangeCard key={workView.value.attemptId} changes={workView.value.changeSet} t={t} /> : null}
        <MessageActions text={text} body={body} locale={locale} copyLabel={redesignText(locale, "copyMessage")} copiedLabel={t("taskCopied")} failedLabel={t("copyFailed")} onReply={onReply} replyLabel={quoteAction?redesignText(locale,quoteAction==="too_long"?"quoteTooLongAction":"quoteReply"):undefined}
          replyDisabled={quoteAction==="too_long"} replyHint={quoteAction==="too_long"?redesignText(locale,"quoteTooLong"):undefined} log={onViewLog ? { label: t("ws.trace.log"), open: onViewLog } : undefined} />
      </div>
    </div>
  </article>;
}
