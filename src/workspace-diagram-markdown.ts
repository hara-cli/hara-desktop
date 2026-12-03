import { marked, Renderer, type Token, type Tokens } from "marked";
import { DIAGRAMS_PER_REPLY } from "./workspace-diagram.ts";

export const DIAGRAM_MARKER = "data-hara-diagram-token";

function diagramFence(token: Tokens.Code): RegExpMatchArray | null {
  if (token.lang?.trim().toLowerCase() !== "mermaid") return null;
  return token.raw.match(/^ {0,3}(`{3,}|~{3,})[ \t]*mermaid[ \t]*\n/iu);
}

function closedFence(raw: string, fence: string): boolean {
  const trimmed = raw.trimEnd();
  const closing = trimmed.slice(trimmed.lastIndexOf("\n") + 1);
  return new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \t]*$`, "u").test(closing);
}

function diagramNonce(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16).padStart(8, "0")).join("");
}

export function isCompleteWorkspaceDiagram(token: Token): boolean {
  if (token.type !== "code") return false;
  const fence = diagramFence(token as Tokens.Code);
  return fence !== null && closedFence(token.raw, fence[1]);
}

export function workspaceDiagramMarkup(text: string, blocked: readonly string[] = [], lexed?: Token[]) {
  const options = { gfm: true, breaks: true };
  const tokens = lexed ?? marked.lexer(text, options);
  const sources = new Map<string, string>();
  const bindings = new Map<Tokens.Code, string>();
  let nonce: string | undefined;
  for (const token of tokens) {
    if (token.type !== "code") continue;
    const code = token as Tokens.Code;
    if (!isCompleteWorkspaceDiagram(token)) continue;
    if (sources.size === DIAGRAMS_PER_REPLY) break;
    if (blocked.some(marker => code.text.includes(marker))) continue;
    nonce ??= diagramNonce();
    const key = `${nonce}-${sources.size}`;
    sources.set(key, code.text);
    bindings.set(code, key);
  }
  const renderer = new Renderer();
  const renderCode = renderer.code.bind(renderer);
  renderer.code = code => {
    const key = bindings.get(code);
    return key ? `<div ${DIAGRAM_MARKER}="${key}"></div>\n` : renderCode(code);
  };
  return { html: marked.parser(tokens, { ...options, renderer }), sources };
}

export function workspacePendingDiagram(text: string): string | null {
  if (!text.includes("\n") || !/[~`]/.test(text) || text.length > 64 * 1024) return null;
  const tokens = marked.lexer(text, { gfm: true });
  const last = tokens[tokens.length - 1] as Tokens.Code | undefined;
  if (last?.type !== "code") return null;
  const opening = diagramFence(last);
  if (!opening || closedFence(last.raw, opening[1])) return null;
  let previousDiagrams = 0;
  for (const token of tokens.slice(0, -1)) {
    if (isCompleteWorkspaceDiagram(token)) previousDiagrams++;
  }
  return previousDiagrams < DIAGRAMS_PER_REPLY ? text.slice(0, text.length - last.raw.length) : null;
}
