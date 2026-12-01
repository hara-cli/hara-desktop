import type { Locale, makeT } from "./i18n.ts";
import { coreText, workspaceCoreMessage } from "./core-i18n.ts";
import { WORKSPACE_KEY_SET } from "./i18n-catalog.ts";
import type { Key } from "./i18n.ts";
export function WorkspaceRpcErrorNotice({ value, technicalDetail, locale, t, className }: {
  value: string; technicalDetail?: string; locale: Locale; t: ReturnType<typeof makeT>; className: string;
}) {
  if (!value) return null;
  return <div className={className} role="alert">{workspaceCoreMessage(value, locale) ?? (WORKSPACE_KEY_SET.has(value) ? t(value as Key) : coreText("core.error.request_failed", locale))}
    {technicalDetail ? <details><summary>{t("technicalDetails")}</summary><pre>{technicalDetail}</pre></details> : null}</div>;
}
