import { useId, useState } from "react";
import { EllipsisHorizontalIcon, PauseCircleIcon } from "@heroicons/react/24/outline";
import type { makeT } from "./i18n";
import type { PausedAction, PausedCloseout } from "./workspace-paused-closeout";

export function WorkspacePausedCloseout({ card, t, disabled, resumeDisabled, onAction, onViewLog }: {
  card: PausedCloseout; t: ReturnType<typeof makeT>; disabled: boolean; resumeDisabled: boolean;
  onAction(action: Exclude<PausedAction, "review">): void; onViewLog?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const tryNewApproach = ["no_progress", "strategy_stall", "unattended_token_budget"].includes(card.reason);
  const keepsChat = card.reason === "native_context_limit" || card.reason === "native_resume_timeout";
  const renderAction = (action: PausedAction, primary: boolean) => {
    const className = "hs-btn " + (primary ? "pri" : "sec");
    if (action === "review") return <button key={action} type="button" className={className}
      aria-expanded={expanded} aria-controls={id + "-evidence"} onClick={() => setExpanded(open => !open)}>{t("ws.paused.action.review")}</button>;
    return <button key={action} type="button" className={className} onClick={() => onAction(action)}
      disabled={disabled || resumeDisabled && (action === "continue" || action === "retry_load")}>{t(`ws.paused.action.${action}`)}</button>;
  };
  return <section className="wsd-resume wsd-paused-closeout" aria-labelledby={id} data-recovery="paused" data-pill-target="blocked">
    <header className="wsd-paused-header">
      <span><PauseCircleIcon className="hico" aria-hidden="true" />{t("ws.paused.title")}</span>
      {onViewLog ? <details className="hd-message-more">
        <summary className="hd-message-action" aria-label={t("ws.paused.more")}><EllipsisHorizontalIcon /></summary>
        <div className="hd-message-options"><button type="button" onClick={event => {
          const menu = event.currentTarget.closest("details");
          menu?.querySelector("summary")?.focus();
          if (menu) menu.open = false;
          onViewLog();
        }}>{t("ws.trace.log")}</button></div>
      </details> : null}
    </header>
    <strong id={id}>{t(`ws.paused.reason.${card.reason}`)}</strong>
    {tryNewApproach ? <p>{t("ws.paused.newApproach")}</p> : null}
    <div id={id + "-evidence"} hidden={!expanded}>
      {(["done", "artifacts", "remaining"] as const).map(key => card[key].length ? <div key={key}>
        <h4>{t(`ws.paused.evidence.${key}`)}</h4>
        <ul>{card[key].map((value, index) => <li key={index}>{value}</li>)}</ul>
      </div> : null)}
      {card.done.length + card.artifacts.length + card.remaining.length === 0 ? <p>{t("ws.paused.noEvidence")}</p> : null}
    </div>
    <footer className="wsd-paused-footer">
      <p>{t(keepsChat ? "ws.paused.kept" : "ws.paused.safety")}</p>
      <div className="wsd-resume-actions">
        {card.secondaryActions.map(action => renderAction(action, false))}
        {card.primaryAction ? renderAction(card.primaryAction, true) : null}
      </div>
    </footer>
  </section>;
}
