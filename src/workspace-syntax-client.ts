import type { SyntaxToken } from "./workspace-syntax";

export type SyntaxRequest = { id: number; source: string; language: string };
export type SyntaxResponse = { id: number; lines: SyntaxToken[][] | null };

export const MAX_WORKSPACE_CODE_BYTES = 512 * 1024;
const MAX_LINE_BYTES = 4 * 1024;
const encoder = new TextEncoder();

export function workspaceCodeTooLong(source: string, knownLines?: readonly string[]): boolean {
  if (source.length > MAX_WORKSPACE_CODE_BYTES) return true;
  const lines = knownLines ?? source.split("\n");
  return lines.length > 10_000 || encoder.encode(source).length > MAX_WORKSPACE_CODE_BYTES
    || lines.some(line => line.length > MAX_LINE_BYTES || encoder.encode(line).length > MAX_LINE_BYTES);
}

const MAX_QUEUED_BLOCKS = 16;
const WORKER_BUDGET_MS = 1_500;
type Job = {
  request: SyntaxRequest;
  timer?: ReturnType<typeof setTimeout>;
  signal: AbortSignal;
  detach: () => void;
  resolve: (lines: SyntaxResponse["lines"]) => void;
};

let worker: Worker | null = null;
let active: Job | undefined;
let lastId = 0;
const pending: Job[] = [];

function takeNext() {
  if (active) return;
  const job = pending.shift();
  if (!job) return;
  active = job;
  if (job.signal.aborted) { finish(job, null); return; }
  try {
    const current = worker ??= new Worker(new URL("./workspace-syntax-worker.ts", import.meta.url), { type: "module" });
    current.onmessage = (event: MessageEvent<SyntaxResponse>) => {
      if (current === worker && active === job && event.data?.id === job.request.id) {
        finish(job, event.data.lines);
      }
    };
    current.onerror = (event) => {
      event.preventDefault();
      if (current === worker) finish(job, null, true);
    };
    current.onmessageerror = () => { if (current === worker) finish(job, null, true); };
    job.timer = setTimeout(() => finish(job, null, true), WORKER_BUDGET_MS);
    current.postMessage(job.request);
  } catch { finish(job, null, true); }
}

function finish(job: Job, lines: SyntaxResponse["lines"], discardWorker = false) {
  if (active !== job) return;
  clearTimeout(job.timer);
  if (discardWorker) {
    worker?.terminate();
    worker = null;
  }
  active = undefined;
  job.detach();
  job.resolve(lines);
  takeNext();
}

/** One active worker and a bounded queue, shared by visible conversation code blocks. */
export function requestWorkspaceSyntax(source: string, language: string, signal: AbortSignal): Promise<SyntaxResponse["lines"]> {
  if (signal.aborted || typeof Worker === "undefined" || pending.length >= MAX_QUEUED_BLOCKS
    || workspaceCodeTooLong(source)) return Promise.resolve(null);
  return new Promise(resolve => {
    const cancel = () => {
      if (active === job) { finish(job, null, true); return; }
      const index = pending.indexOf(job);
      if (index < 0) return;
      pending.splice(index, 1);
      job.detach();
      resolve(null);
    };
    const job: Job = { request: { id: ++lastId, source, language }, resolve, signal, detach: () => signal.removeEventListener("abort", cancel) };
    signal.addEventListener("abort", cancel, { once: true });
    pending.push(job);
    takeNext();
  });
}
