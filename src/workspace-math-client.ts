import DOMPurify from "dompurify";
import {
  MATH_CACHE_LIMIT,
  MATH_CACHE_MAX_BYTES,
  MATH_QUEUE_LIMIT,
  MATH_WORKER_TIMEOUT_MS,
  sanitizeMathHtml,
  validateMathSource,
  type MathResult,
} from "./workspace-math.ts";
import type { MathWorkerRequest, MathWorkerResponse } from "./workspace-math-worker.ts";

const utf8 = new TextEncoder();

// Bounded FIFO cache with both entry-count (500) and total-byte (2 MiB) caps.
const cache = new Map<string, { html: string; bytes: number }>();
let cacheBytes = 0;

function cacheKey(source: string, display: boolean): string {
  return `${display ? "d" : "i"}:${source}`;
}

export function getCachedMathHtml(source: string, display: boolean): string | null {
  return cache.get(cacheKey(source, display))?.html ?? null;
}

function setCachedMathHtml(source: string, display: boolean, html: string): void {
  const key = cacheKey(source, display);
  const bytes = utf8.encode(key).length + utf8.encode(html).length;
  if (bytes > MATH_CACHE_MAX_BYTES) return;
  const existing = cache.get(key);
  if (existing) {
    cacheBytes -= existing.bytes;
    cache.delete(key);
  }
  while (cache.size >= MATH_CACHE_LIMIT || cacheBytes + bytes > MATH_CACHE_MAX_BYTES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    const entry = cache.get(oldest);
    if (entry) cacheBytes -= entry.bytes;
    cache.delete(oldest);
  }
  cache.set(key, { html, bytes });
  cacheBytes += bytes;
}

let stylesPromise: Promise<void> | null = null;
function loadMathStyles(): Promise<void> {
  stylesPromise ??= Promise.all([
    import("./generated/katex-woff2.css"),
    import("./workspace-math.css"),
  ]).then(() => undefined);
  stylesPromise.catch(() => { stylesPromise = null; });
  return stylesPromise;
}

type Job = {
  request: MathWorkerRequest;
  timer?: ReturnType<typeof setTimeout>;
  signal: AbortSignal;
  detach: () => void;
  resolve: (result: MathResult) => void;
};

let worker: Worker | null = null;
let active: Job | undefined;
let lastId = 0;
const pending: Job[] = [];

// Cooldown after timeouts so repeated pathological formulas cannot trigger a worker rebuild storm.
let consecutiveTimeouts = 0;
let cooldownUntil = 0;

function takeNext(): void {
  if (active) return;
  const job = pending.shift();
  if (!job) return;
  active = job;
  if (job.signal.aborted) { finish(job, { failure: "timeout" }); return; }
  if (Date.now() < cooldownUntil) { finish(job, { failure: "timeout" }); return; }
  try {
    const current = worker ??= new Worker(new URL("./workspace-math-worker.ts", import.meta.url), { type: "module" });
    current.onmessage = (event: MessageEvent<MathWorkerResponse>) => {
      if (current !== worker || active !== job || event.data?.id !== job.request.id) return;
      consecutiveTimeouts = 0;
      const raw = event.data.result;
      if ("html" in raw) {
        const sanitized = sanitizeMathHtml(raw.html, DOMPurify);
        if (sanitized) {
          setCachedMathHtml(job.request.source, job.request.display, sanitized);
          finish(job, { html: sanitized });
        } else {
          finish(job, { failure: "unsupported" });
        }
      } else {
        finish(job, raw);
      }
    };
    current.onerror = event => {
      event.preventDefault();
      if (current === worker) finish(job, { failure: "invalid" }, true);
    };
    current.onmessageerror = () => {
      if (current === worker) finish(job, { failure: "invalid" }, true);
    };
    job.timer = setTimeout(() => {
      consecutiveTimeouts++;
      cooldownUntil = Date.now() + (consecutiveTimeouts >= 3 ? 10_000 : 1_000);
      finish(job, { failure: "timeout" }, true);
    }, MATH_WORKER_TIMEOUT_MS);
    current.postMessage(job.request);
  } catch {
    finish(job, { failure: "invalid" }, true);
  }
}

function finish(job: Job, result: MathResult, discardWorker = false): void {
  if (active !== job) return;
  clearTimeout(job.timer);
  if (discardWorker) {
    worker?.terminate();
    worker = null;
  }
  active = undefined;
  job.detach();
  job.resolve(result);
  queueMicrotask(takeNext);
}

/** Render one formula in the dedicated KaTeX Worker with pre-gate, cache, timeout, and DOMPurify. */
export async function requestWorkspaceMath(
  source: string,
  display: boolean,
  signal: AbortSignal,
): Promise<MathResult> {
  const gate = validateMathSource(source);
  if (gate) return { failure: gate };
  const cached = getCachedMathHtml(source, display);
  if (cached !== null) {
    void loadMathStyles();
    return { html: cached };
  }
  if (signal.aborted || typeof Worker === "undefined" || pending.length >= MATH_QUEUE_LIMIT) {
    return { failure: "timeout" };
  }
  if (Date.now() < cooldownUntil) return { failure: "timeout" };
  await loadMathStyles();
  if (signal.aborted) return { failure: "timeout" };
  return new Promise(resolve => {
    const cancel = () => {
      if (active === job) { finish(job, { failure: "timeout" }, true); return; }
      const index = pending.indexOf(job);
      if (index < 0) return;
      pending.splice(index, 1);
      job.detach();
      resolve({ failure: "timeout" });
    };
    const job: Job = {
      request: { id: ++lastId, source, display },
      signal,
      resolve,
      detach: () => signal.removeEventListener("abort", cancel),
    };
    signal.addEventListener("abort", cancel, { once: true });
    pending.push(job);
    takeNext();
  });
}
