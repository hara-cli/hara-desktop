import { useId, useState } from "react";
import { CheckCircleIcon, ChevronRightIcon, ClipboardDocumentIcon, XCircleIcon } from "@heroicons/react/24/outline";
import { copyTextToClipboard } from "./clipboard";
import type { makeT } from "./i18n";
import { CHAT_WORK_HIDDEN, type WorkCommandRun } from "./workspace-chat-work";
import "./workspace-command-card.css";

export function WorkspaceCommandCard({ command, t }: { command: WorkCommandRun; t: ReturnType<typeof makeT> }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<boolean>();
  const masked = command.cmd === CHAT_WORK_HIDDEN;
  const StatusIcon = command.exit === 0 ? CheckCircleIcon : XCircleIcon;
  const status = command.exit === 0 ? t("ws.commandCard.succeeded") : t("ws.commandCard.failed", { code: command.exit });
  return <section className="wsd-command-card" aria-label={t("ws.commandCard.label")}>
    <div className="wsd-command-row">
      <button type="button" className="wsd-command-toggle" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(value => !value)}>
        <ChevronRightIcon aria-hidden="true" />
        {masked ? <span>{t("ws.changeCard.hidden")}</span>
          : <code dir="ltr"><span aria-hidden="true">$ </span>{command.cmd}</code>}
      </button>
      <span className="wsd-command-status" data-state={command.exit === 0 ? "success" : "failure"}><StatusIcon aria-hidden="true" />{status}</span>
      {command.copyable && !masked ? <button type="button" className="wsd-command-copy" aria-label={t("ws.commandCard.copy")}
        title={t("ws.commandCard.copy")} onClick={async () => setCopied(await copyTextToClipboard(command.cmd))}>
        <ClipboardDocumentIcon aria-hidden="true" />
      </button> : null}
    </div>
    <div id={id} className="wsd-command-details" hidden={!open}>
      {open ? <>
        {!masked ? <pre dir="ltr"><code>{command.cmd}</code></pre> : null}
        <dl><dt>{t("ws.commandCard.directory")}</dt><dd><code dir="ltr">{command.dir}</code></dd></dl>
      </> : null}
    </div>
    {copied !== undefined ? <span className="wsd-command-copy-notice" role="status">{t(copied ? "ws.commandCard.copied" : "ws.commandCard.copyFailed")}</span> : null}
  </section>;
}
