import { useEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { useWorkspaceLiveTrace } from "./WorkspaceLiveTrace";
import { WorkspaceConversationCapsule } from "./WorkspaceShell";
import type { makeT, Key } from "./i18n";
import type { RuntimeStageReport } from "./runtime-stage-events";
import type { WorkspaceDevModel } from "./workspace-dev-state";
import { conversationPillState, type PillTarget } from "./workspace-pill-state";

type Capsule = ComponentProps<typeof WorkspaceConversationCapsule>;
const targets: Record<PillTarget, string> = {
  blocked: '[data-pill-target="blocked"]',
  folder: ".hd-folder-request",
  question: '.wsd-user-question,[data-pill-target="question"]',
  approval: '[data-pill-target="approval"]',
  async: ".wsd-ask-async-list",
  running: ".wsd-trace-status,.wsd-wait,.wsd-assistant-draft",
  done: ".wsd-message.is-agent:not(.wsd-assistant-draft .wsd-message)",
};
function findTarget(scroll: HTMLDivElement, target: PillTarget) {
  if (target === "async") return scroll.parentElement?.querySelector<HTMLElement>(targets.async) ?? null;
  const matches = scroll.querySelectorAll<HTMLElement>(targets[target]);
  if (target === "blocked" && !matches.length) return scroll.querySelector<HTMLElement>('.wsd-wait-failure[data-wait-failure="runtime_rate_limit"]');
  if (target === "running" && !matches.length) return scroll.querySelector<HTMLElement>(".hs-col.wsd-thread > :last-child");
  return target === "done" ? matches.item(matches.length - 1) : matches.item(0);
}
function outOfView(scroll: HTMLElement, target: HTMLElement) {
  const viewport = scroll.getBoundingClientRect(), rect = target.getBoundingClientRect();
  return rect.top < viewport.top + (target.scrollHeight > viewport.height - 136 ? 16 : 56)
    || rect.top > viewport.bottom - 80;
}
function reducedMotion() {
  return ["reduced", "off"].includes(document.documentElement.dataset.motion ?? "")
    || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function WorkspaceConversationPill({ model, scroll, busy, runId, reports, disconnected, blocked, rateLimitCard,
  folder, question, approval, asyncQuestion, showTrace, t, ...capsule }: Capsule & {
    model: WorkspaceDevModel; scroll: RefObject<HTMLDivElement | null>; busy: boolean; runId: string | null;
    reports: readonly RuntimeStageReport[]; disconnected: boolean; blocked: boolean; rateLimitCard: boolean;
    folder: boolean; question: boolean; approval: boolean; asyncQuestion: boolean; showTrace: boolean; t: ReturnType<typeof makeT>;
  }) {
  const trace = useWorkspaceLiveTrace(model);
  const activeRun = useRef<string | null>(null), flash = useRef<{ target: HTMLElement; timer: number } | null>(null);
  const [finished, setFinished] = useState<RuntimeStageReport>(), [outside, setOutside] = useState(false);
  const [jumped, setJumped] = useState("");
  const active = reports.find(report => report.runId === runId);
  useEffect(() => {
    if (disconnected) { activeRun.current = null; setFinished(undefined); return; }
    if (busy && runId) { activeRun.current = runId; setFinished(undefined); return; }
    const previous = activeRun.current;
    if (!previous) return;
    const terminal = reports.find(report => report.runId === previous && report.state !== "running");
    if (!terminal) return;
    activeRun.current = null;
    if (terminal.state === "completed" && showTrace) setFinished(terminal);
  }, [busy, runId, reports, disconnected, showTrace]);

  const state = conversationPillState({ disconnected, busy, trace: showTrace ? trace : null, report: active,
    blocked, rateLimitCard, folder, question, approval, async: asyncQuestion, finished: showTrace ? finished : undefined });
  const targetName = state?.target;

  // The scroll ref belongs to a later sibling; observe it after the parent commit.
  useEffect(() => {
    const area = scroll.current, target = area && targetName ? findTarget(area, targetName) : null;
    if (!area || !target) { setOutside(false); return; }
    const check = () => {
      const outside = targetName !== "async" && outOfView(area, target);
      setOutside(outside);
      if (!outside && targetName === "done") setFinished(undefined);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(area);
    observer.observe(target);
    const timeline = target.parentElement;
    if (timeline) observer.observe(timeline);
    area.addEventListener("scroll", check, { passive: true });
    return () => { observer.disconnect(); area.removeEventListener("scroll", check); };
  }, [scroll, targetName, busy, runId, reports, trace?.phase]);

  useEffect(() => () => {
    if (flash.current) {
      window.clearTimeout(flash.current.timer);
      flash.current.target.removeAttribute("data-pill-flash");
    }
  }, []);

  const jump = () => {
    const area = scroll.current, target = area && targetName ? findTarget(area, targetName) : null;
    if (!area || !target) return;
    const viewport = area.getBoundingClientRect(), rect = target.getBoundingClientRect();
    const top = area.scrollTop + rect.top - viewport.top;
    const center = Math.max(76, (viewport.height - Math.min(rect.height, viewport.height)) / 2);
    const still = reducedMotion();
    if (targetName !== "async") area.scrollTo({ top: targetName === "done" ? top - 76 : top - center, behavior: still ? "auto" : "smooth" });
    if (flash.current) {
      window.clearTimeout(flash.current.timer);
      flash.current.target.removeAttribute("data-pill-flash");
    }
    target.setAttribute("data-pill-flash", "");
    flash.current = { target, timer: window.setTimeout(() => target.removeAttribute("data-pill-flash"), still ? 250 : 900) };
    setJumped(t(targetName === "done" ? "ws.pill.jumpedDone" : targetName === "running" ? "ws.pill.jumpedProgress" : "ws.pill.jumpedCard"));
  };

  const tool = state?.kind === "working" && ["read", "write", "edit", "search", "list", "command", "generic"].includes(state.copy);
  const status = state ? tool ? t(`ws.trace.action.${state.copy}` as Key) : t(`ws.pill.${state.copy}` as Key, { n: state.value ?? "" }) : "";
  const label = tool && typeof state?.value === "string" ? `${status} · ${state.value}` : status;
  const announcement = state?.kind === "working" ? t("ws.pill.working") : status;
  return <>
    <WorkspaceConversationCapsule {...capsule} activity={state ? { kind: state.kind, waitingForAccess: state.copy === "folder" || state.copy === "approval", label, outside, hint: t("ws.pill.jump"), jump } : undefined} />
    <span role="status" className="hd-visually-hidden">{announcement}</span>
    <span role="status" className="hd-visually-hidden">{jumped}</span>
  </>;
}
