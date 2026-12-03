import { DIAGRAM_MAX_BYTES, validateDiagramResult, type DiagramResult } from "./workspace-diagram.ts";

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

export function requestWorkspaceDiagram(source: string, signal: AbortSignal): Promise<DiagramResult> {
  if (source.length > DIAGRAM_MAX_BYTES || new TextEncoder().encode(source).byteLength > DIAGRAM_MAX_BYTES) {
    return Promise.resolve({ failure: "limit" });
  }
  if (signal.aborted || queue.length >= QUEUE_LIMIT) return Promise.resolve({ failure: "timeout" });
  return new Promise(resolve => {
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    const abort = () => finish({ failure: "timeout" });
    function finish(result: DiagramResult) {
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
      startNext();
    }
    const job = { start: () => {
      try {
        worker = new Worker(new URL("./workspace-diagram-worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = event => finish(validateDiagramResult(event.data));
        worker.onerror = worker.onmessageerror = () => finish({ failure: "invalid" });
        timer = setTimeout(abort, DEADLINE);
        worker.postMessage(source);
      } catch {
        finish({ failure: "invalid" });
      }
    } };
    signal.addEventListener("abort", abort, { once: true });
    queue.push(job);
    startNext();
  });
}
