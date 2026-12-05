import { useEffect, useRef, useState } from "react";
import { ShellDialog } from "./WorkspaceShell";
import { parsePreviewReady, previewCsvCopy, visiblePreviewText, type PreviewReady, type PreviewRef } from "./workspace-file-preview";
import "./workspace-file-preview.css";

/** No production caller: Core G2 advertises zero formats. The feature-gated native
 * adapter clears on missed checks and notifies `onInvalidated` without new content. */
export interface NativePreviewSession {
  start(referenceId: string): Promise<unknown>;
  close(previewId: string): void;
  cancel?(): void;
  onInvalidated(handler: () => void): () => void;
}
export function WorkspaceFilePreview({ file, native, scope, locale }: { file: PreviewRef; native: NativePreviewSession; scope: string; locale: string }) {
  const [view, setView] = useState<{ scope: string; referenceId: string; value: PreviewReady } | null>(null);
  const [phase, setPhase] = useState<"idle" | "waiting" | "failed">("idle");
  const serial = useRef(0), alive = useRef(false), lease = useRef<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const label = (zh: string, en: string, hant: string) => locale === "zh-Hans" ? zh : locale === "zh-Hant" ? hant : en;
  useEffect(() => {
    alive.current = true; setView(null); setPhase("idle");
    const unsubscribe = native.onInvalidated(() => { serial.current++; lease.current = null; setView(null); setPhase("idle"); });
    return () => { alive.current = false; serial.current++; unsubscribe(); if (lease.current) native.close(lease.current); else native.cancel?.(); lease.current = null; };
  }, [native, scope, file.referenceId]);
  const dismiss = () => { serial.current++; if (lease.current) native.close(lease.current); lease.current = null; setView(null); setPhase("idle"); button.current?.focus(); };
  const open = async () => {
    if (phase === "waiting" || lease.current) return;
    const request = ++serial.current; setPhase("waiting");
    const next = parsePreviewReady(await native.start(file.referenceId).catch(() => null), file.format);
    if (!alive.current || serial.current !== request) { if (next) native.close(next.previewId); return; }
    if (!next) { setPhase("failed"); return; }
    lease.current = next.previewId; setView({ scope, referenceId: file.referenceId, value: next }); setPhase("idle");
  };
  const value = view?.scope === scope && view.referenceId === file.referenceId ? view.value.content : null;
  return <div className="wk-card wsd-document-preview-card" data-hara-file-preview="true">
    <span>{file.name}</span> <button ref={button} type="button" onClick={() => void open()} disabled={phase === "waiting" || !!value}>{label("预览", "Preview", "預覽")}</button>
    {phase === "waiting" && <div role="status">{label("等你在系统对话框里确认…", "Waiting for confirmation in the system dialog…", "等你在系統對話框裡確認…")}</div>}
    {phase === "failed" && <div role="alert">{label("无法预览此文件。", "Could not preview this file.", "無法預覽此檔案。")}</div>}
    {value && <ShellDialog label={file.name} onClose={dismiss} className="wsd-document-preview-modal">
      <section data-hara-file-preview="true" onCopy={event => { if (value.kind === "csv") { event.preventDefault(); event.clipboardData.setData("text/plain", previewCsvCopy(value.rows)); } }}>
        <h2>{file.name}</h2><button type="button" onClick={dismiss}>{label("关闭", "Close", "關閉")}</button>
        <div>{file.format.toUpperCase()} · {file.bytes} B</div>
        {value.kind === "md" ? <pre className="wsd-document-preview-text">{visiblePreviewText(value.text)}</pre> : <>
          <div className="wsd-document-preview-grid" tabIndex={0}><table><tbody>{value.rows.map((row, i) => <tr key={i}>{row.map((cell,j) => <td key={j}>{visiblePreviewText(cell.display)}{cell.clipped ? "…" : ""}</td>)}</tr>)}</tbody></table></div>
          {value.moreRows && <p>{label("只显示前 200 行，更多行没有载入。", "Only the first 200 rows are shown.", "只顯示前 200 列，更多列沒有載入。")}</p>}
          {value.moreColumns && <p>{label("只显示前 50 列。", "Only the first 50 columns are shown.", "只顯示前 50 欄。")}</p>}
          <button type="button" onClick={() => void navigator.clipboard.writeText(previewCsvCopy(value.rows)).catch(() => {})}>{label("复制为安全文本", "Copy as safe text", "複製為安全文字")}</button>
        </>}
      </section>
    </ShellDialog>}
  </div>;
}
