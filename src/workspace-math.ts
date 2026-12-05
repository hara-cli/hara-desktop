import type DOMPurify from "dompurify";
import { KATEX_CSS_CLASSES } from "./generated/katex-classes.ts";

export const MATH_MARKER = "data-hara-math-token";
export const MATH_MAX_BYTES = 4 * 1024;
export const MATH_PER_REPLY = 64;
export const MATH_MAX_SIZE = 16;
export const MATH_MAX_EXPAND = 1000;
export const MATH_WORKER_TIMEOUT_MS = 1_500;
export const MATH_QUEUE_LIMIT = 32;
export const MATH_CACHE_LIMIT = 500;
export const MATH_CACHE_MAX_BYTES = 2 * 1024 * 1024;

export type MathFailure = "limit" | "unsupported" | "invalid" | "timeout";
export type MathResult = { html: string } | { failure: MathFailure };

const utf8 = new TextEncoder();

// Disallowed characters: Unicode format (incl. all bidi controls & ZWSP), surrogates,
// and control characters except LF, CR, TAB.
const UNSAFE_FORMAT_OR_SURROGATE = /[\p{Cf}\p{Cs}]/u;
const UNSAFE_CONTROL = /[\p{Cc}]/u;

// TeX double-caret character encoding (e.g. ^^2e, ^^e2)
const DOUBLE_CARET = /\^\^/u;

// Pre-parse forbidden command gate (does NOT skip % comments; matches @-internal names too):
// - \char / \@char (arbitrary codepoint / bidi / surrogate injection)
// - HTML / URL / external / MathJax-class commands (defense-in-depth alongside trust:false)
// - Macro definitions, state pollution, and file I/O commands
// - Overlap / raise / smash / phantom visual-spoofing commands
// - Fixed negative spacing macros (\negthinspace, \negmedspace, \negthickspace)
const FORBIDDEN_COMMAND =
  /\\@?(?:char|href|url|htmlId|htmlClass|htmlStyle|htmlData|includegraphics|class|cssId|def|gdef|edef|xdef|let|futurelet|global|newcommand|renewcommand|providecommand|catcode|input|include|write|openin|openout|mathllap|mathrlap|mathclap|llap|rlap|clap|raisebox|smash|phantom|hphantom|vphantom|negthinspace|negmedspace|negthickspace)(?![A-Za-z@])/u;

// Explicit negative spacing arguments (e.g. \kern-40em, \mkern -50mu, \hspace*{-2em})
const NEGATIVE_SPACING = /\\@?(?:kern|mkern|hskip|mskip|hspace\*?|vspace\*?)\s*\{?\s*-/u;

// Bounded count for fixed small negative thinspace (\!) so \int\!\int works but repeated negative shift cannot spoof layout
const MAX_NEG_THIN_EXCLAM = 4;

export function hasUnsafeMathText(value: string): boolean {
  if (UNSAFE_FORMAT_OR_SURROGATE.test(value)) return true;
  const withoutAllowedWs = value.replace(/[\n\r\t]/g, "");
  return UNSAFE_CONTROL.test(withoutAllowedWs);
}

/** Pre-parse gate run before dispatching to the KaTeX Worker. */
export function validateMathSource(source: string): MathFailure | null {
  if (typeof source !== "string" || !source.trim()) return "invalid";
  if (source.length > MATH_MAX_BYTES || utf8.encode(source).length > MATH_MAX_BYTES) return "limit";
  if (hasUnsafeMathText(source)) return "unsupported";
  if (DOUBLE_CARET.test(source)) return "unsupported";
  if (FORBIDDEN_COMMAND.test(source)) return "unsupported";
  if (NEGATIVE_SPACING.test(source)) return "unsupported";
  const negThinCount = source.match(/\\!/g)?.length ?? 0;
  if (negThinCount > MAX_NEG_THIN_EXCLAM) return "unsupported";
  return null;
}

export const MATH_ALLOWED_TAGS = [
  "span", "svg", "path", "line", "rect", "g",
  "math", "semantics", "mrow", "mi", "mn", "mo", "msup", "msub", "msubsup",
  "mfrac", "msqrt", "mroot", "mtable", "mtr", "mtd", "mtext", "mspace",
  "mover", "munder", "munderover", "mpadded", "menclose", "mstyle", "mphantom", "annotation",
] as const;

export const MATH_FORBID_TAGS = [
  "a", "img", "script", "iframe", "object", "embed", "form", "input", "style",
  "link", "foreignObject", "use", "annotation-xml", "maction", "mglyph",
] as const;

export const MATH_ALLOWED_ATTR = [
  "class", "style", "aria-hidden", "viewBox", "width", "height", "preserveAspectRatio",
  "d", "x1", "y1", "x2", "y2", "stroke", "stroke-width", "fill",
  "xmlns", "display", "encoding", "mathvariant", "stretchy", "fence", "separator",
  "lspace", "rspace", "accent", "accentunder", "columnalign", "rowspacing",
  "columnspacing", "displaystyle", "scriptlevel",
  "linethickness", "notation", "minsize", "maxsize", "symmetric", "voffset", "depth", "mathcolor", "mathbackground",
] as const;

export const MATH_FORBID_ATTR = [
  "href", "xlink:href", "src", "action", "formaction",
] as const;

// Structural/semantic KaTeX atom classes emitted by katex.mjs that are not standalone CSS selectors.
const KATEX_STRUCTURAL_CLASSES = new Set([
  "mord", "mbin", "mrel", "mopen", "mclose", "mpunct", "minner", "mop",
  "mtight", "nobreak", "colorbox", "vbox", "thinbox", "inner",
]);

const DESK_RESERVED_CLASS = /^(?:hd|wsd|md|hs)-/u;

export function sanitizeMathClass(raw: string): string {
  const kept: string[] = [];
  for (const token of raw.trim().split(/\s+/u)) {
    if (!token || DESK_RESERVED_CLASS.test(token)) continue;
    if (KATEX_CSS_CLASSES.has(token) || KATEX_STRUCTURAL_CLASSES.has(token)) kept.push(token);
  }
  return kept.join(" ");
}

const ALLOWED_STYLE_PROPS = new Set([
  "height", "top", "bottom", "left", "right",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "width", "min-width", "vertical-align",
  "border", "border-bottom-width", "border-top-width", "border-right-width", "border-left-width",
  "border-style", "border-color",
  "font-size", "color", "background-color",
]);

const FORBIDDEN_STYLE_VALUE = /url\s*\(|expression\s*\(|var\s*\(|calc\s*\(|@import|javascript:/iu;
const SAFE_LENGTH_LIST = /^(?:(?:[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:em|ex|px|%|rem|ch)?|0)(?:\s+(?:[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:em|ex|px|%|rem|ch)?|0)){0,3}|auto)$/iu;
const SAFE_COLOR = /^(?:#(?:[a-f0-9]{3}|[a-f0-9]{4}|[a-f0-9]{6}|[a-f0-9]{8})|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)\s*\)|transparent|currentcolor|[a-z]{3,20})$/iu;
const SAFE_BORDER_STYLE = /^(?:solid|dashed|dotted|none)$/iu;
const SAFE_BORDER_SHORTHAND = /^(?:[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:em|ex|px|%)|0)\s+(?:solid|dashed|dotted)\s+(?:#(?:[a-f0-9]{3}|[a-f0-9]{4}|[a-f0-9]{6}|[a-f0-9]{8})|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|transparent|currentcolor|[a-z]{3,20})$/iu;
const SAFE_VERTICAL_ALIGN = /^(?:baseline|middle|top|bottom|sub|super|text-top|text-bottom|[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:em|ex|px|%)|0)$/iu;

export function sanitizeMathStyle(raw: string): string {
  if (!raw) return "";
  const kept: string[] = [];
  for (const decl of raw.split(";")) {
    const colon = decl.indexOf(":");
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!ALLOWED_STYLE_PROPS.has(prop) || !val || FORBIDDEN_STYLE_VALUE.test(val)) continue;
    let ok = false;
    if (prop === "color" || prop === "border-color" || prop === "background-color") ok = SAFE_COLOR.test(val);
    else if (prop === "border-style") ok = SAFE_BORDER_STYLE.test(val);
    else if (prop === "border") ok = SAFE_BORDER_SHORTHAND.test(val);
    else if (prop === "vertical-align") ok = SAFE_VERTICAL_ALIGN.test(val);
    else ok = SAFE_LENGTH_LIST.test(val);
    if (ok) kept.push(`${prop}:${val}`);
  }
  return kept.join(";");
}

export function sanitizeMathColor(raw: string): string {
  const val = raw.trim();
  if (!val || FORBIDDEN_STYLE_VALUE.test(val)) return "";
  return SAFE_COLOR.test(val) ? val : "";
}

/**
 * Sanitize Worker-produced KaTeX HTML through a strict DOMPurify profile,
 * validate class, style, and mathcolor/mathbackground attributes via hooks,
 * and reject if any output text node contains Cf, Cs, or illegal Cc characters.
 */
export function sanitizeMathHtml(rawHtml: string, purify: typeof DOMPurify): string | null {
  if (typeof rawHtml !== "string" || !rawHtml) return null;
  let hookInstalled = false;
  const onAttr = (_node: Element, data: { attrName: string; attrValue: string; keepAttr: boolean }) => {
    const name = data.attrName.toLowerCase();
    if (name === "class") {
      const cleaned = sanitizeMathClass(data.attrValue);
      if (cleaned) data.attrValue = cleaned;
      else data.keepAttr = false;
    } else if (name === "style") {
      const cleaned = sanitizeMathStyle(data.attrValue);
      if (cleaned) data.attrValue = cleaned;
      else data.keepAttr = false;
    } else if (name === "mathcolor" || name === "mathbackground") {
      const cleaned = sanitizeMathColor(data.attrValue);
      if (cleaned) data.attrValue = cleaned;
      else data.keepAttr = false;
    }
  };
  try {
    purify.addHook("uponSanitizeAttribute", onAttr);
    hookInstalled = true;
    const sanitized = purify.sanitize(rawHtml, {
      ALLOWED_TAGS: [...MATH_ALLOWED_TAGS],
      FORBID_TAGS: [...MATH_FORBID_TAGS],
      ALLOWED_ATTR: [...MATH_ALLOWED_ATTR],
      FORBID_ATTR: [...MATH_FORBID_ATTR],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
    });
    if (!sanitized) return null;
    if (typeof document !== "undefined") {
      const template = document.createElement("template");
      template.innerHTML = sanitized;
      const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode.nodeValue ?? "";
        const parent = walker.currentNode.parentElement;
        // KaTeX itself inserts a single ZWSP strut inside <span class="vlist-s"> for fraction/root alignment.
        if (text === "\u200B" && parent?.tagName === "SPAN" && parent.className === "vlist-s") continue;
        // KaTeX's hidden MathML subtree (.katex-mathml math) legitimately emits invisible math operators U+2061–U+2064
        // (e.g. function application for \sin/\log/\lim/\max/\det/\operatorname, invisible separator for \!).
        const effective = parent?.closest(".katex-mathml math") ? text.replace(/[\u2061-\u2064]/gu, "") : text;
        if (hasUnsafeMathText(effective)) return null;
      }
      return template.innerHTML;
    }
    // Non-DOM fallback check (allowing only KaTeX's vlist-s ZWSP strut and U+2061–U+2064 inside .katex-mathml <math>)
    const scrubbed = sanitized
      .replace(/<span class="vlist-s">\u200B<\/span>/g, "")
      .replace(/<span class="katex-mathml">\s*<math\b[\s\S]*?<\/math>\s*<\/span>/g, block => block.replace(/[\u2061-\u2064]/gu, ""));
    if (hasUnsafeMathText(scrubbed)) return null;
    return sanitized;
  } catch {
    return null;
  } finally {
    if (hookInstalled) purify.removeHook("uponSanitizeAttribute");
  }
}

// Controlled WeakMap storing original delimited math source ($...$ or $$...$$) per mounted element,
// so whole-message copy (plainMessageText) and selection copy restore original TeX instead of
// triplicating HTML + MathML + annotation text.
const mathCopySources = new WeakMap<HTMLElement, string>();

export function registerMathCopySource(element: HTMLElement | null, delimitedSource: string): void {
  if (element) mathCopySources.set(element, delimitedSource);
}

export function getMathCopySource(element: Element): string | undefined {
  return element instanceof HTMLElement ? mathCopySources.get(element) : undefined;
}
