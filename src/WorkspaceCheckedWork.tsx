import { useId, useState, type ReactNode } from "react";
import {
  ChevronRightIcon, CommandLineIcon, DocumentTextIcon, EllipsisHorizontalIcon, FolderOpenIcon,
  GlobeAltIcon, MagnifyingGlassIcon, NoSymbolIcon, XCircleIcon,
} from "@heroicons/react/24/outline";
import { CHAT_WORK_HIDDEN, type WorkCommandRun, type WorkToolDetail } from "./workspace-chat-work";
import type { DocumentPreviewSource } from "./WorkspaceFilePreview";
import { WorkspaceWebStepSources } from "./WorkspaceWebSources";
import type { WebSearchStep } from "./workspace-web-search";
import type { makeT } from "./i18n";
import type { RuntimeStageReport } from "./runtime-stage-events";
import { CHECKED_WORK_ACTIONS, checkedWork } from "./workspace-live-trace";
import "./workspace-live-trace.css";

const VISIBLE_ROWS = 20;
const ICONS = {
  read: DocumentTextIcon, search: MagnifyingGlassIcon, list: FolderOpenIcon,
  command: CommandLineIcon, generic: EllipsisHorizontalIcon,
};

export function WorkspaceCheckedWork({ report, t, details, commands, webSearches, currentWeb, openFile, opening, documentPreviews, renderDocument }: {
  report: RuntimeStageReport; t: ReturnType<typeof makeT>; details?: readonly WorkToolDetail[]; commands?: readonly WorkCommandRun[]; webSearches?: readonly WebSearchStep[];
  currentWeb?(): boolean;
  openFile?(endSeq: number, label: string): void; opening?: boolean;
  documentPreviews?:ReadonlyMap<number,DocumentPreviewSource>; renderDocument?(source:DocumentPreviewSource):ReactNode;
}) {
  const [open, setOpen] = useState(false), [all, setAll] = useState(false);
  const id = useId();
  const { rows, counts, failures } = checkedWork(report, details, commands, currentWeb?.() ? webSearches : undefined, documentPreviews ? new Set(documentPreviews.keys()) : undefined);
  if (!rows.length) return null;
  const webCount = rows.filter(row => row.webQuery).reduce((sum, row) => sum + row.count, 0);
  const displayCounts = { ...counts, search: counts.search - webCount };
  const summary = [...(webCount ? [t(webCount === 1 ? "ws.web.searchOne" : "ws.web.searchMany", { n: webCount })] : []),
    ...CHECKED_WORK_ACTIONS.filter(action => displayCounts[action] > 0)
      .map(action => t(`ws.checkedWork.${action}.${displayCounts[action] === 1 ? "one" : "many"}`, { n: displayCounts[action] }))].join(t("ws.checkedWork.separator"));
  const visible = all ? rows : rows.slice(0, VISIBLE_ROWS);
  return <div className="wsd-checked-work">
    <button type="button" className="wsd-checked-work-summary" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <ChevronRightIcon aria-hidden="true" />
      <span className="wsd-checked-work-summary-text">{summary}</span>
      {failures ? <span className="wsd-checked-work-failed"><span aria-hidden="true">·</span><XCircleIcon aria-hidden="true" />{t("ws.checkedWork.failures", { n: failures })}</span> : null}
    </button>
    <div id={id} className="wsd-checked-work-details" hidden={!open}>
      <ol aria-label={t("ws.checkedWork.label")}>
        {open ? visible.map(row => {
          const Icon = row.web ? GlobeAltIcon : ICONS[row.action];
          const file = row.detail?.ref, query = row.webQuery ?? row.detail?.query;
          const label = file?.rel.split("/").pop() ?? row.target;
          const document=documentPreviews?.get(row.seq);
          return <li key={row.seq}>
            <Icon aria-hidden="true" />
            <span>{t(`ws.checkedWork.action.${row.web ? "web" : row.action}`)}</span>
            {document && renderDocument ? renderDocument(document) : label && file && openFile ? <button type="button" className="md-file-link wsd-checked-work-file" disabled={opening}
              onClick={() => openFile(row.seq, label)}>{label}</button> : row.target ? <code>{row.target}</code> : null}
            {query === CHAT_WORK_HIDDEN ? <span className="wsd-checked-work-masked">{t(row.webSearch ? "ws.web.queryHidden" : "ws.changeCard.hidden")}</span>
              : query ? <q>{query}</q> : null}
            {row.webSearch && row.webSearch.sources.length > 0 ? <span>{t(row.webSearch.sources.length===1?"ws.web.sourceOne":"ws.web.sourceCount",{n:row.webSearch.sources.length})}</span> : null}
            {row.count > 1 ? <span>×{row.count}</span> : null}
            {row.outcome === "error" ? <span className="wsd-checked-work-failed"><XCircleIcon aria-hidden="true" />{t("ws.checkedWork.failed")}</span>
              : row.outcome === "cancelled" ? <span className="wsd-checked-work-stopped"><NoSymbolIcon aria-hidden="true" />{t("ws.checkedWork.stopped")}</span> : null}
            {row.webSearch && currentWeb ? <WorkspaceWebStepSources step={row.webSearch} t={t} current={currentWeb} /> : null}
          </li>;
        }) : null}
      </ol>
      {open && rows.length > VISIBLE_ROWS ? <button type="button" className="wsd-checked-work-more" aria-expanded={all} onClick={() => setAll(value => !value)}>
        {all ? t("ws.checkedWork.less") : t("ws.checkedWork.more", { n: rows.length - VISIBLE_ROWS })}
      </button> : null}
    </div>
  </div>;
}
