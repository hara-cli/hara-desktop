import { DIAGRAM_MAX_BYTES, validateDiagramResult, type DiagramResult } from "./workspace-diagram.ts";
import { CHART_MAX_BYTES, validateChartResult, type ChartResult } from "./workspace-chart.ts";

const DEADLINE = 2_000;
const QUEUE_LIMIT = 16;
type Job = { start: () => void };
const queue: Job[] = [];
let running: Job | null = null;

function startNext() {
  if (!running) {
    running = queue.shift() ?? null;
    running?.start();
  }
}

type BlockFailure = { failure: "limit" | "timeout" | "invalid" };

function requestDrawing<T>(source: string, signal: AbortSignal, kind: "diagram" | "chart",
  limit: number, validate: (value: unknown) => T): Promise<T | BlockFailure> {
  if (source.length > limit || new TextEncoder().encode(source).byteLength > limit) {
    return Promise.resolve({ failure: "limit" });
  }
  if (signal.aborted || queue.length >= QUEUE_LIMIT) return Promise.resolve({ failure: "timeout" });
  return new Promise(resolve => {
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    const abort = () => finish({ failure: "timeout" });
    function finish(result: T | BlockFailure) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker?.terminate();
      if (running === job) running = null;
      else {
        const queued = queue.indexOf(job);
        if (queued >= 0) queue.splice(queued, 1);
      }
      resolve(result);
      // React may still be cleaning up sibling blocks for the same view.
      queueMicrotask(startNext);
    }
    const job = { start: () => {
      try {
        worker = new Worker(new URL("./workspace-diagram-worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = event => finish(validate(event.data));
        worker.onerror = worker.onmessageerror = () => finish({ failure: "invalid" });
        timer = setTimeout(abort, DEADLINE);
        worker.postMessage(kind === "chart" ? { kind, source } : source);
      } catch {
        finish({ failure: "invalid" });
      }
    } };
    signal.addEventListener("abort", abort, { once: true });
    queue.push(job);
    startNext();
  });
}

export function requestWorkspaceDiagram(source: string, signal: AbortSignal): Promise<DiagramResult> {
  return requestDrawing(source, signal, "diagram", DIAGRAM_MAX_BYTES, validateDiagramResult);
}

export function requestWorkspaceChart(source: string, signal: AbortSignal): Promise<ChartResult> {
  return requestDrawing(source, signal, "chart", CHART_MAX_BYTES, validateChartResult);
}
