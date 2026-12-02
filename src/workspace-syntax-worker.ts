import { highlightWorkspaceCode } from "./workspace-syntax";
import type { SyntaxRequest, SyntaxResponse } from "./workspace-syntax-client";

const worker = globalThis as unknown as {
  onmessage: ((event: MessageEvent<SyntaxRequest>) => void) | null;
  postMessage(response: SyntaxResponse): void;
};

worker.onmessage = async ({ data }) => {
  const { id, source, language } = data;
  try {
    const lines = await highlightWorkspaceCode(source, language);
    worker.postMessage({ id, lines });
  } catch {
    worker.postMessage({ id, lines: null });
  }
};
