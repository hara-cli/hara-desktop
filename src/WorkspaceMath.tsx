import { useEffect, useRef, useState } from "react";
import type { makeT } from "./i18n";
import { MessageCopyButton } from "./MessageCopyButton";
import { registerMathCopySource, type MathResult } from "./workspace-math";
import { getCachedMathHtml, requestWorkspaceMath } from "./workspace-math-client";

type Translate = ReturnType<typeof makeT>;
type MathCopy = { copiedLabel: string; copyFailedLabel: string };

function useMathResult(source: string, display: boolean): MathResult | null {
  const cached = getCachedMathHtml(source, display);
  const [result, setResult] = useState<MathResult | null>(() => (cached !== null ? { html: cached } : null));
  useEffect(() => {
    const hit = getCachedMathHtml(source, display);
    if (hit !== null) {
      setResult({ html: hit });
      return;
    }
    const scope = new AbortController();
    void requestWorkspaceMath(source, display, scope.signal).then(next => {
      if (!scope.signal.aborted) setResult(next);
    });
    return () => scope.abort();
  }, [source, display]);
  return result;
}

export function WorkspaceMathInline({ source, raw }: { source: string; raw: string }) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const result = useMathResult(source, false);
  useEffect(() => {
    registerMathCopySource(hostRef.current, raw);
  }, [raw, result]);

  if (!result || "failure" in result) {
    return (
      <span ref={hostRef} className="wsd-math wsd-math-inline">
        <code>{raw}</code>
      </span>
    );
  }
  return (
    <span
      ref={hostRef}
      className="wsd-math wsd-math-inline"
      dangerouslySetInnerHTML={{ __html: result.html }}
    />
  );
}

export function WorkspaceMathBlock({
  source,
  raw,
  t,
  copy,
}: {
  source: string;
  raw: string;
  t: Translate;
  copy: MathCopy;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const result = useMathResult(source, true);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    registerMathCopySource(hostRef.current, raw);
  }, [raw, result]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || !result || "failure" in result) {
      setOverflows(false);
      return;
    }
    const check = () => setOverflows(el.scrollWidth > el.clientWidth + 1);
    check();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [result]);

  if (!result) {
    return (
      <div className="wsd-math-block-wrap">
        <div ref={hostRef} className="wsd-math wsd-math-block">
          <pre className="wsd-math-fallback-source"><code>{raw}</code></pre>
        </div>
      </div>
    );
  }
  if ("failure" in result) {
    const noticeKey = result.failure === "limit"
      ? "ws.math.limit"
      : result.failure === "timeout"
      ? "ws.math.timeout"
      : result.failure === "unsupported"
      ? "ws.math.unsupported"
      : null;
    return (
      <div className="wsd-math-block-wrap">
        {noticeKey ? <p className="wsd-math-fallback-note" role="status">{t(noticeKey)}</p> : null}
        <div ref={hostRef} className="wsd-math wsd-math-block">
          <pre className="wsd-math-fallback-source"><code>{raw}</code></pre>
        </div>
      </div>
    );
  }
  return (
    <div className="wsd-math-block-wrap">
      <div
        ref={hostRef}
        className="wsd-math wsd-math-block"
        role={overflows ? "region" : undefined}
        tabIndex={overflows ? 0 : undefined}
        aria-label={overflows ? t("ws.math.blockRegion") : undefined}
        dangerouslySetInnerHTML={{ __html: result.html }}
      />
      <MessageCopyButton
        className="wsd-math-copy"
        text={source}
        copyLabel={t("ws.math.copySource")}
        copiedLabel={copy.copiedLabel}
        failedLabel={copy.copyFailedLabel}
        showSuccessIcon
      />
    </div>
  );
}
