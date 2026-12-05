import { MATH_MAX_EXPAND, MATH_MAX_SIZE, validateMathSource, type MathResult } from "./workspace-math.ts";

export type MathWorkerRequest = { id: number; source: string; display: boolean };
export type MathWorkerResponse = { id: number; result: MathResult };

type KatexModule = typeof import("katex").default;
let katexPromise: Promise<KatexModule> | null = null;

function loadKatex(): Promise<KatexModule> {
  katexPromise ??= import("katex").then(mod => mod.default);
  katexPromise.catch(() => { katexPromise = null; });
  return katexPromise;
}

self.onmessage = async (event: MessageEvent<unknown>) => {
  const data = event.data as Partial<MathWorkerRequest> | null;
  if (!data || typeof data !== "object" || typeof data.id !== "number"
    || typeof data.source !== "string" || typeof data.display !== "boolean") {
    return;
  }
  const { id, source, display } = data;
  const gate = validateMathSource(source);
  if (gate) {
    self.postMessage({ id, result: { failure: gate } } satisfies MathWorkerResponse);
    return;
  }
  try {
    const katex = await loadKatex();
    const html = katex.renderToString(source, {
      displayMode: display,
      output: "htmlAndMathml",
      throwOnError: true,
      trust: false,
      globalGroup: false,
      strict: "ignore",
      maxSize: MATH_MAX_SIZE,
      maxExpand: MATH_MAX_EXPAND,
      macros: {},
    });
    self.postMessage({ id, result: { html } } satisfies MathWorkerResponse);
  } catch {
    self.postMessage({ id, result: { failure: "invalid" } } satisfies MathWorkerResponse);
  }
};
