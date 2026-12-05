import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import katex from "katex";
import { buildKatexWoff2Css } from "../scripts/build-katex-woff2-css.mjs";
import { makeT } from "../src/i18n.ts";
import {
  MATH_ALLOWED_ATTR,
  MATH_ALLOWED_TAGS,
  MATH_FORBID_TAGS,
  MATH_MARKER,
  MATH_MAX_BYTES,
  MATH_MAX_EXPAND,
  MATH_MAX_SIZE,
  MATH_PER_REPLY,
  hasUnsafeMathText,
  sanitizeMathClass,
  sanitizeMathStyle,
  validateMathSource,
} from "../src/workspace-math.ts";
import { workspaceRichMarkup } from "../src/workspace-math-markdown.ts";
import { workspaceRichStreamBoundary, workspaceRichStreamSections } from "../src/workspace-rich-markdown.ts";
import { citationMarkdown } from "../src/workspace-web-citation-markdown.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("generated WOFF2-only KaTeX CSS matches scripts/build-katex-woff2-css.mjs and drops .woff/.ttf", () => {
  const sourceCss = fs.readFileSync(path.join(ROOT, "node_modules/katex/dist/katex.min.css"), "utf8");
  const expected = buildKatexWoff2Css(sourceCss, ROOT);
  const committed = fs.readFileSync(path.join(ROOT, "src/generated/katex-woff2.css"), "utf8");
  assert.equal(committed, expected, "src/generated/katex-woff2.css must match generated output");
  assert.equal(/\.woff\)|\.ttf\)/.test(committed), false);
  assert.match(committed, /katex\/dist\/fonts\/KaTeX_Main-Regular\.woff2/);
});

test("B1 pre-parse gate rejects visual spoofing, bidi/control/surrogate chars, char codegen, HTML/URL, macro/file commands, and repeated negative thinspace", () => {
  const rejected = [
    "\\kern-40em x",
    "\\mkern-50mu x",
    "\\hskip-10em x",
    "\\mskip-18mu x",
    "\\hspace{-5em} x",
    "\\vspace*{-5em} x",
    "\\mathllap{Hara says}",
    "\\mathrlap{fake}",
    "\\mathclap{fake}",
    "\\llap{fake}",
    "\\rlap{fake}",
    "\\raisebox{30em}{fake}",
    "\\smash{x}",
    "\\phantom{secret}",
    "\\char\"202E",
    "\\char\"D800",
    "\\@char\"202E",
    "^^2e",
    "a\u202Eb",
    "a\u200Bb",
    "a\uD800b",
    "a\u0000b",
    "\\href{https://evil.example}{click}",
    "\\url{https://evil.example}",
    "\\htmlData{x=1}{y}",
    "\\htmlId{id}{y}",
    "\\htmlClass{hd-btn}{y}",
    "\\htmlStyle{color:red}{y}",
    "\\includegraphics{a.png}",
    "\\class{hd-btn}{y}",
    "\\cssId{id}{y}",
    "\\gdef\\a{\\a}\\a",
    "\\def\\x{1}\\x",
    "\\@def\\x{1}",
    "\\newcommand{\\x}{1}",
    "\\input{/etc/passwd}",
    "x % \\href{https://evil.example}{hidden in comment}",
    "\\negthinspace x",
    "\\negmedspace x",
    "\\negthickspace x",
    "\\!".repeat(20) + "x",
  ];
  for (const sample of rejected) {
    assert.equal(validateMathSource(sample), "unsupported", `expected unsupported for: ${JSON.stringify(sample)}`);
  }
  assert.equal(validateMathSource("x".repeat(MATH_MAX_BYTES + 1)), "limit");
  assert.equal(validateMathSource("   "), "invalid");
  // Legitimate small negative thinspace in double integral passes
  assert.equal(validateMathSource("\\int\\!\\int f(x,y)\\,dx\\,dy"), null);
});

test("KaTeX 0.19.1 benign corpus renders with trust:false and passes class/style/text-node sanitization cleanly", () => {
  const benign = [
    ["E = mc^2", false],
    ["\\frac{a+b}{c}", false],
    ["\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}", true],
    ["\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}", true],
    ["\\boxed{x^2 + y^2 = r^2}", true],
    ["\\fcolorbox{red}{yellow}{a+b}", false],
    ["\\sum_{i=1}^{n} x_i \\le \\sqrt[3]{y}", false],
  ];
  for (const [tex, display] of benign) {
    assert.equal(validateMathSource(tex), null, `benign formula should pass gate: ${tex}`);
    const html = katex.renderToString(tex, {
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
    assert.ok(html.includes("<math"), "htmlAndMathml output includes <math>");
    assert.ok(html.includes('aria-hidden="true"'), "visual span carries aria-hidden");
    assert.equal(
      hasUnsafeMathText(html.replace(/<span class="vlist-s">\u200B<\/span>/g, "")),
      false,
      `no unsafe text chars in KaTeX output for ${tex}`,
    );
    // Verify all emitted class tokens are accepted by sanitizeMathClass (no unexpected drops)
    for (const m of html.matchAll(/\bclass="([^"]+)"/g)) {
      const cleaned = sanitizeMathClass(m[1]);
      assert.ok(cleaned.length > 0, `class="${m[1]}" should survive sanitizeMathClass`);
    }
    // Verify all emitted style declarations are accepted by sanitizeMathStyle
    for (const m of html.matchAll(/\bstyle="([^"]+)"/g)) {
      const cleaned = sanitizeMathStyle(m[1]);
      assert.ok(cleaned.length > 0, `style="${m[1]}" should survive sanitizeMathStyle`);
    }
  }
});

test("sanitizer strips Desk reserved classes, dangerous style values, and detects unsafe output text nodes", () => {
  assert.equal(sanitizeMathClass("hd-btn wsd-send md-rich hs-field katex mord"), "katex mord");
  assert.equal(
    sanitizeMathStyle("height:1.2em;background:url(https://evil.example);position:fixed;z-index:9999;border-bottom-width:0.04em;color:#7c5cff"),
    "height:1.2em;border-bottom-width:0.04em;color:#7c5cff",
  );
  assert.equal(sanitizeMathStyle("color:var(--hara-accent)"), "");
  assert.equal(hasUnsafeMathText("normal 123\n\t"), false);
  assert.equal(hasUnsafeMathText("spoof\u202Etext"), true);
  assert.equal(hasUnsafeMathText("zwsp\u200Btext"), true);
  assert.ok(MATH_ALLOWED_TAGS.includes("mstyle") && MATH_ALLOWED_TAGS.includes("mphantom"));
  assert.ok(MATH_FORBID_TAGS.includes("annotation-xml") && MATH_FORBID_TAGS.includes("maction") && MATH_FORBID_TAGS.includes("mglyph"));
  assert.ok(MATH_ALLOWED_ATTR.includes("mathvariant") && MATH_ALLOWED_ATTR.includes("columnalign") && MATH_ALLOWED_ATTR.includes("encoding"));
});

test("B2 tokenizer excludes currency, code fences, inline code, links; coexists with P2 file links and [n] citations on overlap", () => {
  // Currency, inline code, and fenced math blocks must NOT become math placeholders
  const nonMath = "Price is $10 and $5 to $10. Code `$x^2$`.\n\n```math\nE=mc^2\n```\n";
  const nonMathRes = workspaceRichMarkup(nonMath, [], undefined, { math: true, ssr: false });
  assert.equal(nonMathRes.mathSources.size, 0, "currency, inline code, and fenced math code block are not converted");

  // Overlap case 1: `$a [1] b$ and see [2].`
  // [1] overlaps math -> math falls back to plain raw text; BOTH [1] and [2] remain valid citation placeholders!
  const overlapText = "$a [1] b$ and see [2].";
  const nonce = "a".repeat(32);
  const m1 = { n: 1, start: overlapText.indexOf("[1]"), end: overlapText.indexOf("[1]") + 3 };
  const m2 = { n: 2, start: overlapText.indexOf("[2]"), end: overlapText.indexOf("[2]") + 3 };
  const cited = citationMarkdown(overlapText, overlapText, [m1, m2], nonce);
  assert.equal(cited.placeholders.length, 2, "both [1] and [2] stay valid citations");
  const renderedOverlap = workspaceRichMarkup(
    cited.text,
    cited.placeholders.map(p => p.key),
    undefined,
    { math: true, ssr: false },
  );
  assert.equal(renderedOverlap.mathSources.size, 0, "overlapped math falls back to plain text");
  assert.ok(renderedOverlap.html.includes(cited.placeholders[0].key), "[1] placeholder survives in output");
  assert.ok(renderedOverlap.html.includes(cited.placeholders[1].key), "[2] placeholder survives in output");

  // Overlap case 2: P2 file link marker inside math `$a P2MARKER b$` + separate valid math `$x^2$`
  const p2Text = "Overlap $a P2MARKER b$ and ok $x^2$.";
  const renderedP2 = workspaceRichMarkup(p2Text, ["P2MARKER"], undefined, { math: true, ssr: false });
  assert.equal(renderedP2.mathSources.size, 1, "only non-overlapping $x^2$ becomes math placeholder");
  assert.ok(renderedP2.html.includes("P2MARKER"), "P2 marker remains intact");

  // Per-reply cap (64)
  const many = Array.from({ length: MATH_PER_REPLY + 5 }, (_, i) => `$x_${i}$`).join(" ");
  const manyRes = workspaceRichMarkup(many, [], undefined, { math: true, ssr: false });
  assert.equal(manyRes.mathSources.size, MATH_PER_REPLY);

  // SSR path emits zero portal placeholders
  const ssrRes = workspaceRichMarkup("Inline $x^2$ and:\n\n$$\ny = 1\n$$\n", [], undefined, { math: true, ssr: true });
  assert.equal(ssrRes.mathSources.size, 0);
  assert.equal(ssrRes.html.includes(MATH_MARKER), false);
});

test("streaming boundary and sections keep unclosed $$ as plain text and emit closed $$ blocks", () => {
  const unclosed = "Intro\n\n$$\nx^2 + y^2";
  assert.equal(workspaceRichStreamBoundary(unclosed), 0, "unclosed $$ stays in unfinished suffix");

  const closed = "Intro\n\n$$\nx^2 + y^2\n$$\n\nTrailing";
  const boundary = workspaceRichStreamBoundary(closed);
  assert.ok(boundary > 0 && boundary < closed.length);
  const sections = workspaceRichStreamSections(closed.slice(0, boundary));
  assert.equal(sections.length, 1);
  assert.ok(sections[0].tokens.some(tok => tok.type === "workspaceMathBlock"));
});

test("trilingual ws.math.* strings are present in en, zh-Hans, and zh-Hant", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale);
    for (const key of ["ws.math.blockRegion", "ws.math.copySource", "ws.math.limit", "ws.math.timeout", "ws.math.unsupported"]) {
      const val = t(key);
      assert.ok(val && val !== key, `${locale} missing ${key}`);
    }
  }
});
