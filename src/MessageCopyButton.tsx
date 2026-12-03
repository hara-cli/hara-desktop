import { useEffect, useRef, useState } from "react";
import { copyTextToClipboard } from "./clipboard";
import { CheckIcon } from "@heroicons/react/24/outline";
import { IconCopy } from "./icons";
import "./MessageCopyButton.css";

type CopyState = "idle" | "copied" | "failed";

interface MessageCopyButtonProps {
  text: string | (() => string);
  copyLabel: string;
  copiedLabel: string;
  failedLabel: string;
  className?: string;
  showLabel?: boolean;
  showSuccessIcon?: boolean;
}

export function MessageCopyButton({
  text,
  copyLabel,
  copiedLabel,
  failedLabel,
  className = "",
  showLabel = false,
  showSuccessIcon = false,
}: MessageCopyButtonProps) {
  const [state, setState] = useState<CopyState>("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setState("idle");
  }, [text]);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const label = state === "copied" ? copiedLabel : state === "failed" ? failedLabel : copyLabel;
  const copy = (): void => {
    void copyTextToClipboard(typeof text === "function" ? text() : text).then((ok) => {
      setState(ok ? "copied" : "failed");
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setState("idle");
        timerRef.current = null;
      }, 1_600);
    });
  };

  return (
    <button
      type="button"
      className={`message-copy-button${className ? ` ${className}` : ""}`}
      data-state={state}
      aria-label={label}
      title={label}
      onClick={copy}
    >
      {showSuccessIcon && state === "copied" ? <CheckIcon width={14} height={14} aria-hidden="true" /> : <IconCopy size={14} />}
      {state !== "idle" || showLabel ? <span className={showSuccessIcon && state === "copied" && !showLabel ? "md-copy-announcement" : undefined} aria-live={state !== "idle" ? "polite" : undefined}>{label}</span> : null}
    </button>
  );
}
