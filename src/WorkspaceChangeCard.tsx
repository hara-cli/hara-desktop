import { useId, useState } from "react";
import { ChevronRightIcon, ClipboardDocumentIcon, PencilSquareIcon } from "@heroicons/react/24/outline";
import { copyTextToClipboard } from "./clipboard";
import type { makeT } from "./i18n";
import { chatWorkUnifiedDiff, type WorkChangeSet, type WorkFileChange, type WorkHunk } from "./workspace-chat-work";
import "./workspace-change-card.css";

type Translate = ReturnType<typeof makeT>;
const FIRST_FILES = 6;

function ChangeCounts({ adds, dels, t }: Pick<WorkFileChange, "adds" | "dels"> & { t: Translate }) {
  if (adds === null && dels === null) return null;
  const description = [adds === null ? "" : t("ws.changeCard.linesAdded", { n: adds }), dels === null ? "" : t("ws.changeCard.linesRemoved", { n: dels })]
    .filter(Boolean).join(t("ws.checkedWork.separator"));
  return <span className="wsd-change-counts" role="img" aria-label={description}>
    {adds === null ? null : <span className="is-add" aria-hidden="true">+{adds}</span>}
    {dels === null ? null : <span className="is-delete" aria-hidden="true">−{dels}</span>}
  </span>;
}

function Hunk({ hunk }: { hunk: WorkHunk }) {
  let oldLine = hunk.oldStart, newLine = hunk.newStart;
  return <div className="wsd-change-hunk">{hunk.lines.map(([mark, text], index) => <div className="wsd-change-line" data-line={mark} key={index}>
    <span className="wsd-change-line-number" aria-hidden="true">{mark === "+" ? "" : oldLine++}</span>
    <span className="wsd-change-line-number" aria-hidden="true">{mark === "-" ? "" : newLine++}</span>
    <span className="wsd-change-line-sign">{mark}</span><code>{text}</code>
  </div>)}</div>;
}

function ChangeFile({ file, t }: { file: WorkFileChange; t: Translate }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const details = file.hunks;
  const path = <code className="wsd-change-path" title={file.rel}>{file.rel}</code>;
  const kind = file.kind === "modify" ? null : <span className="wsd-change-kind">{t(`ws.changeCard.kind.${file.kind}`, { from: file.from ?? "" })}</span>;
  const counts = <ChangeCounts adds={file.adds} dels={file.dels} t={t} />;
  return <li className="wsd-change-file">
    <div className="wsd-change-file-row">
      {details ? <button type="button" className="wsd-change-file-toggle" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(value => !value)}><ChevronRightIcon aria-hidden="true" />{path}</button>
        : <span className="wsd-change-file-name">{path}</span>}
      {kind}
      {file.omitted ? <span className="wsd-change-omitted">{t(`ws.changeCard.omitted.${file.omitted}`)}</span> : null}
      {file.omitted === "binary" || file.omitted === "secret" || file.omitted === "outside" ? null : counts}
    </div>
    {details ? <div id={id} className="wsd-change-hunks" role="region" aria-label={t("ws.changeCard.hunks", { file: file.rel })}
      tabIndex={open ? 0 : undefined} hidden={!open}>
      {open ? details.map((hunk, index) => {
        const prior = details[index - 1];
        const gap = prior ? hunk.oldStart - prior.oldStart - prior.lines.filter(([mark]) => mark !== "+").length : 0;
        return <div key={`${hunk.oldStart}:${hunk.newStart}`}>
          {gap > 0 ? <p className="wsd-change-gap">{t("ws.changeCard.unchanged", { n: gap })}</p> : null}
          <Hunk hunk={hunk} />
        </div>;
      }) : null}
    </div> : null}
  </li>;
}

export function WorkspaceChangeCard({ changes, t }: { changes: WorkChangeSet; t: Translate }) {
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState<boolean>();
  if (!changes.files.length && !changes.moreFiles && !changes.outside) return null;
  const files = all ? changes.files : changes.files.slice(0, FIRST_FILES);
  const title = changes.files.length ? t(changes.files.length === 1 ? "ws.changeCard.titleOne" : "ws.changeCard.titleMany", { n: changes.files.length }) : t("ws.changeCard.title");
  const adds = changes.files.reduce((sum, file) => sum + (file.adds ?? 0), 0), dels = changes.files.reduce((sum, file) => sum + (file.dels ?? 0), 0);
  const countsComplete = changes.files.length > 0 && Number.isSafeInteger(adds) && Number.isSafeInteger(dels) && !changes.moreFiles && !changes.outside
    && changes.files.every(file => file.adds !== null && file.dels !== null && !file.omitted);
  const copyable = changes.copyable && changes.files.every(file => file.kind === "add" || file.kind === "modify");
  return <section className="wsd-change-card" aria-label={title}>
    <header><PencilSquareIcon aria-hidden="true" /><strong>{title}</strong>
      {countsComplete ? <ChangeCounts adds={adds} dels={dels} t={t} /> : null}
      {copyable ? <button type="button" className="wsd-change-copy" onClick={async () => {
        const patch = chatWorkUnifiedDiff(changes);
        setCopied(patch ? await copyTextToClipboard(patch) : false);
      }}><ClipboardDocumentIcon aria-hidden="true" />{t("ws.changeCard.copy")}</button> : null}
      {copied !== undefined ? <span role="status">{t(copied ? "taskCopied" : "copyFailed")}</span> : null}
    </header>
    <ul>{files.map(file => <ChangeFile key={JSON.stringify([file.root, file.rel])} file={file} t={t} />)}</ul>
    {changes.files.length > FIRST_FILES ? <button type="button" className="wsd-change-more" aria-expanded={all}
      onClick={() => setAll(value => !value)}>{all ? t("ws.checkedWork.less") : t("ws.changeCard.more", { n: changes.files.length - FIRST_FILES })}</button> : null}
    {changes.moreFiles ? <p>{t("ws.changeCard.unlisted", { n: changes.moreFiles })}</p> : null}
    {changes.outside ? <p>{t("ws.changeCard.omitted.outside")}</p> : null}
  </section>;
}
