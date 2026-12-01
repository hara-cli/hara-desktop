import { useEffect, useRef, useState } from "react";
import { makeT, type Locale } from "./i18n";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import type { ConnectionProbeResult, ConnectionProbeScope } from "./workspace-connection-probe";

function probeMessage(receipt: ConnectionProbeResult, t: ReturnType<typeof makeT>): string {
  const { outcome } = receipt;
  switch (outcome.kind) {
    case "available": return t("ws.connections.probe.available");
    case "model_unavailable": return t("ws.connections.probe.modelUnavailable");
    case "auth": return t(outcome.httpStatus === 403 ? "ws.connections.probe.forbidden" : "ws.connections.probe.auth");
    default: return t(`ws.wait.provider.${outcome.kind}`);
  }
}

export function WorkspaceConnectionProbe({ model, scope, label, locale, disabled }: {
  model: WorkspaceDevModel; scope: ConnectionProbeScope; label: string; locale: Locale; disabled: boolean;
}) {
  const t = makeT(locale);
  const [state, setState] = useState<ConnectionProbeResult | "pending" | "failed" | null>(null);
  const request = useRef<symbol | null>(null);
  useEffect(() => () => { request.current = null; }, [model]);
  const test = async () => {
    if (request.current || disabled) return;
    const attempt = Symbol();
    request.current = attempt;
    setState("pending");
    try {
      const receipt = await model.probeConnection(scope);
      if (request.current === attempt) setState(receipt);
    } catch {
      if (request.current === attempt) setState("failed");
    } finally {
      if (request.current === attempt) request.current = null;
    }
  };
  const receipt = typeof state === "object" ? state : null;
  const buttonLabel = t(receipt || state === "failed" ? "ws.connections.probe.again" : "ws.connections.probe.start");
  return <div>
    <button type="button" disabled={disabled || state === "pending"} onClick={() => void test()} aria-label={`${buttonLabel} · ${label}`}>{buttonLabel}</button>
    <small role="status">
      {state === null ? t("ws.connections.probe.unchecked") : state === "pending" ? t("ws.connections.probe.pending") : state === "failed" ? t("ws.connections.probe.failed") : null}
      {receipt ? <>{probeMessage(receipt, t)} · <time dateTime={receipt.checkedAt}>
        {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(receipt.checkedAt))}
      </time></> : null}
    </small>
  </div>;
}
