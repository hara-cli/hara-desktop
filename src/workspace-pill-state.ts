import type { RuntimeStageReport } from "./runtime-stage-events.ts";
import { isSafeRuntimeTargetLabel } from "./runtime-stage-events.ts";
import { traceRows, traceToolAction, type WorkspaceLiveTrace } from "./workspace-live-trace.ts";

export type PillTarget = "blocked" | "folder" | "question" | "approval" | "async" | "running" | "done";
export type PillState = { kind: "blocked" | "limited" | "waiting" | "working" | "done"; target: PillTarget;
  copy: string; value?: string | number };

export function conversationPillState(input: {
  disconnected: boolean; busy: boolean; trace: WorkspaceLiveTrace | null; report?: RuntimeStageReport;
  blocked: boolean; rateLimitCard: boolean; folder: boolean; question: boolean; approval: boolean; async: boolean;
  finished?: RuntimeStageReport;
}): PillState | null {
  if (input.disconnected) return null;
  if (input.blocked) return { kind: "blocked", target: "blocked", copy: "blocked" };
  if (input.rateLimitCard) return { kind: "limited", target: "blocked", copy: "rateLimited" };
  const { trace } = input;
  if (input.folder || trace?.waitingFor === "folder_access") return { kind: "waiting", target: "folder", copy: "folder" };
  if (input.question || trace?.waitingFor === "question") return { kind: "waiting", target: "question", copy: "question" };
  if (input.approval || trace?.waitingFor === "permission") return { kind: "waiting", target: "approval", copy: "approval" };
  if (input.async) return { kind: "waiting", target: "async", copy: "question" };
  if (input.busy || input.report?.state === "running") {
    if (!trace) return { kind: "working", target: "running", copy: "working" };
    if (trace.delivery === "buffered") return { kind: "working", target: "running", copy: "buffered" };
    if (trace.phase === "writing") return { kind: "working", target: "running", copy: "writing" };
    const span = trace.active.reduce<(typeof trace.active)[number] | undefined>(
      (latest, row) => !latest || row.seq > latest.seq ? row : latest, undefined);
    if (span?.kind === "tool_call") return { kind: "working", target: "running", copy: traceToolAction(span.toolName),
      value: isSafeRuntimeTargetLabel(span.targetLabel) ? span.targetLabel : undefined };
    const copy = span?.kind === "model_roundtrip" || trace.phase === "thinking" ? "thinking"
      : span || trace.phase === "queued" || trace.phase === "starting" ? "starting" : "working";
    return { kind: "working", target: "running", copy };
  }
  if (input.finished?.state === "completed") {
    const steps = traceRows(input.finished).steps;
    return { kind: "done", target: "done", copy: steps ? "steps" : "done", value: steps || undefined };
  }
  return null;
}
