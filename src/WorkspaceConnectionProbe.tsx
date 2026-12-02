import { useEffect, useRef, useState } from "react";
import { makeT, type Locale } from "./i18n";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import type { ConnectionProbeResult, ConnectionProbeScope } from "./workspace-connection-probe";

export function connectionProbeMessage(receipt: ConnectionProbeResult, t: ReturnType<typeof makeT>): string {
  const { outcome } = receipt;
  switch (outcome.kind) {
    case "available": return t("ws.connections.probe.available");
    case "model_unavailable": return t("ws.connections.probe.modelUnavailable");
    case "auth": return t("ws.connections.probe.auth");
    case "subscription": return t("ws.connections.probe.subscription");
    case "billing": return t("ws.connections.probe.billing");
    case "invalid_request": return t("ws.connections.probe.invalidRequest");
    case "network": return t("ws.connections.probe.network");
    case "rate_limited":
    case "server": return t("ws.connections.probe.unavailable");
    case "timeout":
    case "unknown": return t("ws.connections.probe.uncertain");
  }
}

export function WorkspaceConnectionProbe({ model, scope, label, locale, disabled, onChangeKey, onResult, initialState = null }: {
  model: WorkspaceDevModel; scope: ConnectionProbeScope; label: string; locale: Locale; disabled: boolean; onChangeKey?(): void;
  onResult?(result: ConnectionProbeResult | null): void;
  initialState?: ConnectionProbeResult | "failed" | null;
}) {
  const t = makeT(locale);
  const [state, setState] = useState<ConnectionProbeResult | "pending" | "failed" | null>(initialState);
  const request = useRef<symbol | null>(null);
  useEffect(() => () => { request.current = null; }, [model]);
  const test = async () => {
    if (request.current || disabled) return;
    const attempt = Symbol();
    request.current = attempt;
    setState("pending");
    onResult?.(null);
    try {
      const receipt = await model.probeConnection(scope);
      if (request.current === attempt) { setState(receipt); onResult?.(receipt); }
    } catch {
      if (request.current === attempt) setState("failed");
    } finally {
      if (request.current === attempt) request.current = null;
    }
  };
  const receipt = typeof state === "object" ? state : null;
  const outcome = receipt?.outcome;
  const changeKey = onChangeKey && outcome?.kind === "auth" && outcome.httpStatus === 401;
  const detail = outcome?.kind === "auth" && outcome.httpStatus === 403 ? t("ws.connections.probe.forbidden")
    : outcome?.kind === "timeout" ? t("ws.connections.probe.timeoutNote")
    : outcome?.kind === "unknown" ? t("ws.connections.probe.thinkingNote") : null;
  const buttonLabel = t(changeKey ? "ws.connections.probe.changeKey"
    : receipt || state === "failed" ? "ws.connections.probe.again" : "ws.connections.probe.start");
  return <div className="wss-connection-probe">
    <button type="button" disabled={disabled || state === "pending"} onClick={changeKey ? onChangeKey : () => void test()} aria-label={`${buttonLabel} · ${label}`}>{buttonLabel}</button>
    <small role="status">
      {state === null ? t("ws.connections.probe.unchecked") : state === "pending" ? t("ws.connections.probe.pending") : state === "failed" ? t("ws.connections.probe.failed") : null}
      {receipt ? <>{connectionProbeMessage(receipt, t)} · <time dateTime={receipt.checkedAt}>
        {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(receipt.checkedAt))}
      </time>{detail ? <> · {detail}</> : null}</> : null}
    </small>
  </div>;
}
