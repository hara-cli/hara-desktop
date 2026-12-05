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
export function useInteractionSlots(scope: string, rows: ReactElement[], closedKeys?: ReadonlySet<string>): ReactElement[] {
  const previous = useRef<{ scope: string; keys: string[]; seen: Set<string> } | null>(null);
  const prior = previous.current?.scope === scope ? previous.current : null;
  const rank = new Map((prior?.keys ?? []).map((key, index) => [key, index]));
  const seen = prior?.seen ?? new Set<string>();
  const ordered = rows.filter(row => !closedKeys?.has(String(row.key)) || seen.has(String(row.key)))
    .sort((a, b) => (rank.get(String(a.key)) ?? rank.size) - (rank.get(String(b.key)) ?? rank.size));
  useLayoutEffect(() => {
    const current = new Set(seen);
    for (const row of ordered) if (!closedKeys?.has(String(row.key))) current.add(String(row.key));
    previous.current = { scope, keys: ordered.map(row => String(row.key)), seen: current };
  });
  return ordered;
}
