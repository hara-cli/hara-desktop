import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { redesignText } from "./desktop-redesign-copy";
import { Avatar } from "./WorkspaceShell";
import { MessageActions } from "./MessageActions";
import { messageShortRole } from "./conversation-message-layout";
import type { WorkspaceDevAgent } from "./workspace-dev-state";
import type { makeT } from "./i18n";
import "./workspace-rich-markdown.css";

export function WorkspaceMessage({ text, user = false, continuation = false, showAuthor = false, agent, locale, children, evidence, t, onReply, onViewLog, collapseLong = false }: {
  text: string; user?: boolean; continuation?: boolean; showAuthor?: boolean; agent?: WorkspaceDevAgent; locale: string; children: ReactNode; evidence?: ReactNode;
  t: ReturnType<typeof makeT>; onReply?: () => void; onViewLog?: () => void; collapseLong?: boolean;
}) {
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
  return <article aria-label={user ? redesignText(locale, "yourMessage") : redesignText(locale, "messageFrom", { name: agent?.identity.displayName ?? "Hara" })} className={`wsd-message-group hd-chat-message${user ? " is-user" : " is-agent"}${continuation ? " cont" : ""}${showAuthor ? " has-author" : " is-direct"}`}>
    {showAuthor && !user && !continuation ? <div className="hs-who">{agent?.identity.displayName ?? "Hara"}{role ? <span className="hd-message-role"> · {role}</span> : null}</div> : null}
    <div className={`hs-msg${user ? " me" : ""} wsd-message${user ? " is-user" : " is-agent"}${continuation ? " cont" : ""}`}>
      {showAuthor && !user ? <Avatar agent={agent} /> : null}
      <div className="hd-message-body">
        {evidence}
        <div ref={viewport} id={id} className={"md-message-viewport" + (folded ? " md-message-folded" : "")} onFocusCapture={event => {
          if (folded && event.target instanceof HTMLElement
            && event.target.getBoundingClientRect().bottom > (viewport.current?.getBoundingClientRect().bottom ?? Infinity)) setExpanded(true);
        }}><div ref={body} className="hs-bub wsd-bubble">{children}</div></div>
        {foldable ? <button type="button" className="md-rich-toggle md-message-toggle" aria-controls={id} aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}>{t(expanded ? "ws.rich.collapse" : "ws.rich.expandMessage")}</button> : null}
        <MessageActions text={text} body={body} locale={locale} copyLabel={redesignText(locale, "copyMessage")} copiedLabel={t("taskCopied")} failedLabel={t("copyFailed")} onReply={onReply} log={onViewLog ? { label: t("ws.trace.log"), open: onViewLog } : undefined} />
      </div>
    </div>
  </article>;
}
