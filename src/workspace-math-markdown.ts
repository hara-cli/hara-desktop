import { Marked, Renderer, type Token, type TokenizerAndRendererExtension, type Tokens } from "marked";
import { DIAGRAMS_PER_REPLY } from "./workspace-diagram.ts";
import { DIAGRAM_MARKER, isCompleteWorkspaceDiagram, type WorkspaceDrawingSource } from "./workspace-diagram-markdown.ts";
import { MATH_MARKER, MATH_PER_REPLY } from "./workspace-math.ts";

export type WorkspaceMathSource = {
  display: boolean;
  source: string;
  raw: string;
};

interface WorkspaceMathToken extends Tokens.Generic {
  type: "workspaceMathBlock" | "workspaceMathInline";
  raw: string;
  text: string;
  display: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function mathNonce(): string {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    return Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16).padStart(8, "0")).join("");
  }
  return Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2);
}

/** Find next unescaped `$` (not `$$`) starting at or after `from`. */
function findInlineDollarStart(src: string, from = 0): number {
  for (let i = from; i < src.length; i++) {
    if (src[i] === "\\") { i++; continue; }
    if (src[i] === "$") {
      if (src[i + 1] === "$") { i++; continue; }
      return i;
    }
  }
  return -1;
}

const workspaceMathBlockExtension: TokenizerAndRendererExtension = {
  name: "workspaceMathBlock",
  level: "block",
  start(src: string) {
    const match = src.match(/^ {0,3}\$\$/m);
    return match?.index;
  },
  tokenizer(src: string): WorkspaceMathToken | undefined {
    // 1) Multi-line display block: $$\n...\n$$
    const multi = /^ {0,3}\$\$[ \t]*\n([\s\S]*?)\n {0,3}\$\$[ \t]*(?:\n+|$)/.exec(src);
    if (multi && multi[1].trim()) {
      return { type: "workspaceMathBlock", raw: multi[0], text: multi[1].trim(), display: true };
    }
    // 2) Single-line display block on its own line: $$...$$
    const single = /^ {0,3}\$\$(?!\$)([^\n]+?)\$\$[ \t]*(?:\n+|$)/.exec(src);
    if (single && single[1].trim()) {
      return { type: "workspaceMathBlock", raw: single[0], text: single[1].trim(), display: true };
    }
    return undefined;
  },
  renderer(token) {
    const math = token as WorkspaceMathToken;
    return `<pre><code>${escapeHtml(math.raw.trimEnd())}</code></pre>\n`;
  },
};

const workspaceMathInlineExtension: TokenizerAndRendererExtension = {
  name: "workspaceMathInline",
  level: "inline",
  start(src: string) {
    const idx = findInlineDollarStart(src);
    return idx >= 0 ? idx : undefined;
  },
  tokenizer(src: string): WorkspaceMathToken | undefined {
    if (!src.startsWith("$") || src.startsWith("$$")) return undefined;
    // Opening $ must not be followed by whitespace
    if (src.length < 3 || /\s/u.test(src[1])) return undefined;
    for (let i = 1; i < src.length; i++) {
      const ch = src[i];
      if (ch === "\\") { i++; continue; }
      // Inline math cannot cross a blank line or backtick code span
      if (ch === "`") return undefined;
      if (ch === "\n" && src[i + 1] === "\n") return undefined;
      if (ch === "$") {
        // Closing $ must not be preceded by whitespace, and must not be followed by a digit (currency guard)
        if (/\s/u.test(src[i - 1])) return undefined;
        if (i + 1 < src.length && /[0-9]/u.test(src[i + 1])) return undefined;
        const body = src.slice(1, i);
        if (!body.trim()) return undefined;
        return { type: "workspaceMathInline", raw: src.slice(0, i + 1), text: body, display: false };
      }
    }
    return undefined;
  },
  renderer(token) {
    const math = token as WorkspaceMathToken;
    return `<code>${escapeHtml(math.raw)}</code>`;
  },
};

/** Local Marked instance with block + inline math tokenizer extensions (never mutates global `marked`). */
export function createWorkspaceMathMarked(): Marked {
  const instance = new Marked({ gfm: true, breaks: true });
  instance.use({ extensions: [workspaceMathBlockExtension, workspaceMathInlineExtension] });
  return instance;
}

const mathMarked = createWorkspaceMathMarked();

export function lexWorkspaceMath(text: string): Token[] {
  return mathMarked.lexer(text);
}

/** True when a token is a complete closed $$...$$ display math block. */
export function isCompleteWorkspaceMathBlock(token: Token): boolean {
  return token.type === "workspaceMathBlock";
}

function diagramFence(token: Tokens.Code): RegExpMatchArray | null {
  const fence = token.raw.match(/^ {0,3}(`{3,}|~{3,})[ \t]*(mermaid|hara-chart)[ \t]*\n/iu);
  return fence && fence[2].toLowerCase() === token.lang?.trim().toLowerCase() ? fence : null;
}

function walkTokens(tokens: Token[], visit: (token: Token) => void): void {
  for (const token of tokens) {
    visit(token);
    const generic = token as { tokens?: Token[]; items?: Token[]; header?: { tokens?: Token[] }[]; rows?: { tokens?: Token[] }[][] };
    if (Array.isArray(generic.tokens)) walkTokens(generic.tokens, visit);
    if (Array.isArray(generic.items)) walkTokens(generic.items, visit);
    if (Array.isArray(generic.header)) {
      for (const cell of generic.header) if (Array.isArray(cell.tokens)) walkTokens(cell.tokens, visit);
    }
    if (Array.isArray(generic.rows)) {
      for (const row of generic.rows) {
        for (const cell of row) if (Array.isArray(cell.tokens)) walkTokens(cell.tokens, visit);
      }
    }
  }
}

export interface WorkspaceRichMarkupResult {
  html: string;
  diagramSources: Map<string, WorkspaceDrawingSource>;
  mathSources: Map<string, WorkspaceMathSource>;
}

/**
 * Lex and render Markdown with optional P3a diagram/chart placeholders and KaTeX math placeholders.
 * - Uses the local math-aware Marked instance so code fences, inline code, links, and HTML are excluded naturally.
 * - Any math token whose `raw` overlaps a `blocked` marker (P2 file link or [n] citation placeholder)
 *   falls back to plain escaped raw text so the overlapping link/citation remains intact.
 * - In SSR (no `document`), math tokens emit escaped source directly with zero portal placeholders.
 */
export function workspaceRichMarkup(
  text: string,
  blocked: readonly string[] = [],
  lexed?: Token[],
  options: { diagrams?: boolean; math?: boolean; ssr?: boolean } = {},
): WorkspaceRichMarkupResult {
  const enableDiagrams = options.diagrams === true;
  const enableMath = options.math === true;
  const isSsr = options.ssr ?? (typeof document === "undefined");
  const tokens = lexed ?? (enableMath ? mathMarked.lexer(text) : new Marked({ gfm: true, breaks: true }).lexer(text));

  const diagramSources = new Map<string, WorkspaceDrawingSource>();
  const diagramBindings = new Map<Tokens.Code, string>();
  const mathSources = new Map<string, WorkspaceMathSource>();
  const mathBindings = new Map<Token, string>();
  const mathOverlapped = new Set<Token>();

  let nonce: string | undefined;
  let diagramCount = 0;
  let mathCount = 0;

  walkTokens(tokens, token => {
    if (enableDiagrams && token.type === "code" && isCompleteWorkspaceDiagram(token)) {
      const code = token as Tokens.Code;
      if (++diagramCount > DIAGRAMS_PER_REPLY) return;
      if (blocked.some(marker => code.text.includes(marker))) return;
      const fence = diagramFence(code);
      if (!fence) return;
      nonce ??= mathNonce();
      const kind = fence[2].toLowerCase() === "hara-chart" ? "chart" : "diagram";
      const key = `${nonce}-${kind}-${diagramCount - 1}`;
      diagramSources.set(key, { kind, source: code.text });
      diagramBindings.set(code, key);
      return;
    }
    if (enableMath && (token.type === "workspaceMathBlock" || token.type === "workspaceMathInline")) {
      const math = token as WorkspaceMathToken;
      if (blocked.some(marker => math.raw.includes(marker))) {
        mathOverlapped.add(token);
        return;
      }
      if (isSsr) return;
      if (++mathCount > MATH_PER_REPLY) return;
      nonce ??= mathNonce();
      const key = `${nonce}-math-${mathCount - 1}`;
      mathSources.set(key, { display: math.display, source: math.text, raw: math.raw.trimEnd() });
      mathBindings.set(token, key);
    }
  });

  const rendererInstance = new Marked({ gfm: true, breaks: true });
  const baseRenderer = new Renderer();
  const renderCode = baseRenderer.code.bind(baseRenderer);
  baseRenderer.code = code => {
    const key = diagramBindings.get(code);
    return key ? `<div ${DIAGRAM_MARKER}="${key}"></div>\n` : renderCode(code);
  };
  rendererInstance.use({
    renderer: baseRenderer,
    extensions: [
      {
        name: "workspaceMathBlock",
        level: "block",
        renderer(token) {
          const math = token as WorkspaceMathToken;
          if (mathOverlapped.has(token)) return `<p>${escapeHtml(math.raw.trimEnd())}</p>\n`;
          const key = mathBindings.get(token);
          if (key) return `<div ${MATH_MARKER}="${key}"></div>\n`;
          return `<pre><code>${escapeHtml(math.raw.trimEnd())}</code></pre>\n`;
        },
      },
      {
        name: "workspaceMathInline",
        level: "inline",
        renderer(token) {
          const math = token as WorkspaceMathToken;
          if (mathOverlapped.has(token)) return escapeHtml(math.raw);
          const key = mathBindings.get(token);
          if (key) return `<span ${MATH_MARKER}="${key}"></span>`;
          return `<code>${escapeHtml(math.raw)}</code>`;
        },
      },
    ],
  });

  return {
    html: rendererInstance.parser(tokens),
    diagramSources,
    mathSources,
  };
}
