import { useLayoutEffect, useRef, type ReactElement } from "react";
import { detectLocale, type makeT } from "./i18n";
import { localInteractionClock, localInteractionTime, type ClosedInteraction } from "./workspace-interaction-lifecycle";

export function WorkspaceClosedInteraction({ row, t, locale, name }: {
  row: ClosedInteraction; t: ReturnType<typeof makeT>; locale?: string; name?: string;
}) {
  const messageLocale = locale ?? detectLocale();
  const withdrawn = row.kind === "ask_user_question" && row.outcome === "withdrawn";
  const message = withdrawn ? t("ws.interaction.questionWithdrawn", { time: localInteractionClock(row.afterMessageAt, messageLocale) }) : row.kind === "permission" ? t(`ws.interaction.approval.${row.outcome}`)
    : t(row.outcome === "superseded" ? "ws.interaction.questionSuperseded" : "ws.interaction.questionEnded");
  return <p className="wsd-interaction-closed" role="status" data-interaction-closed={row.outcome}>
    {name ? <><bdi>{name}</bdi> · </> : null}{message}
    {row.kind === "permission" ? <> · <time dateTime={row.endedAt}>{localInteractionTime(row.endedAt, messageLocale)}</time></> : null}
  </p>;
}

/** An observed receipt replaces the card's keyed slot, even when several peers are waiting. */
export function useInteractionSlots(scope: string, rows: ReactElement[]): ReactElement[] {
  const previous = useRef<{ scope: string; keys: string[] } | null>(null);
  const rank = new Map((previous.current?.scope === scope ? previous.current.keys : []).map((key, index) => [key, index]));
  const ordered = rows.slice().sort((a, b) => (rank.get(String(a.key)) ?? rank.size) - (rank.get(String(b.key)) ?? rank.size));
  useLayoutEffect(() => { previous.current = { scope, keys: ordered.map(row => String(row.key)) }; });
  return ordered;
}
