import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import createDOMPurify from "dompurify";
import katex from "katex";
import { buildKatexClassesModule, buildKatexWoff2Css } from "../scripts/build-katex-woff2-css.mjs";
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
  sanitizeMathColor,
  sanitizeMathHtml,
  sanitizeMathStyle,
  validateMathSource,
} from "../src/workspace-math.ts";
import { workspaceRichMarkup } from "../src/workspace-math-markdown.ts";
import { workspaceRichStreamBoundary, workspaceRichStreamSections } from "../src/workspace-rich-markdown.ts";
import { citationMarkdown } from "../src/workspace-web-citation-markdown.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("generated WOFF2-only KaTeX CSS and class whitelist match scripts/build-katex-woff2-css.mjs", () => {
  const sourceCss = fs.readFileSync(path.join(ROOT, "node_modules/katex/dist/katex.min.css"), "utf8");
  const expectedCss = buildKatexWoff2Css(sourceCss, ROOT);
  const committedCss = fs.readFileSync(path.join(ROOT, "src/generated/katex-woff2.css"), "utf8");
  assert.equal(committedCss, expectedCss, "src/generated/katex-woff2.css must match generated output");
  assert.equal(/\.woff\)|\.ttf\)/.test(committedCss), false);
  assert.match(committedCss, /katex\/dist\/fonts\/KaTeX_Main-Regular\.woff2/);

  const expectedClasses = buildKatexClassesModule(sourceCss);
  const committedClasses = fs.readFileSync(path.join(ROOT, "src/generated/katex-classes.ts"), "utf8");
  assert.equal(committedClasses, expectedClasses, "src/generated/katex-classes.ts must match generated output");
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

/** Minimal DOM tree harness exercising sanitizeMathHtml's real TreeWalker + parentElement.closest("math") path in Node. */
function withMiniDom(fn) {
  const origDocument = globalThis.document;
  const origNodeFilter = globalThis.NodeFilter;
  function decodeEntities(s) {
    return s
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  }
  function parseTextNodes(html) {
    const stack = [];
    const textNodes = [];
    const tokenRe = /<(\/?)([A-Za-z][A-Za-z0-9:-]*)([^>]*?)(\/?)>|([^<]+)/g;
    for (const m of html.matchAll(tokenRe)) {
      if (m[5] !== undefined) {
        const parent = stack[stack.length - 1] ?? null;
        textNodes.push({ nodeValue: decodeEntities(m[5]), parentElement: parent });
      } else {
        const closing = m[1] === "/";
        const tag = m[2].toLowerCase();
        const attrs = m[3] ?? "";
        const selfClosing = m[4] === "/";
        if (closing) {
          for (let i = stack.length - 1; i >= 0; i--) {
            if (stack[i].tagLower === tag) { stack.length = i; break; }
          }
        } else {
          const classMatch = /\bclass="([^"]*)"/.exec(attrs);
          const parentEl = stack[stack.length - 1] ?? null;
          const el = {
            tagName: tag.toUpperCase(),
            tagLower: tag,
            className: classMatch ? classMatch[1] : "",
            parentElement: parentEl,
            closest(sel) {
              const matchesSimple = (node, part) =>
                part.startsWith(".")
                  ? node.className.split(/\s+/).includes(part.slice(1))
                  : node.tagLower === part.toLowerCase();
              const parts = sel.trim().split(/\s+/);
              const leaf = parts[parts.length - 1];
              let cur = this;
              while (cur) {
                if (matchesSimple(cur, leaf)) {
                  let anc = cur.parentElement;
                  let idx = parts.length - 2;
                  while (idx >= 0 && anc) {
                    if (matchesSimple(anc, parts[idx])) idx--;
                    anc = anc.parentElement;
                  }
                  if (idx < 0) return cur;
                }
                cur = cur.parentElement;
              }
              return null;
            },
          };
          if (!selfClosing) stack.push(el);
        }
      }
    }
    return textNodes;
  }
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  globalThis.document = {
    createElement(tag) {
      if (tag !== "template") throw new Error("unexpected tag " + tag);
      let raw = "";
      return {
        get innerHTML() { return raw; },
        set innerHTML(v) { raw = v; this.content = { _html: v }; },
        content: { _html: "" },
      };
    },
    createTreeWalker(content) {
      const nodes = parseTextNodes(content._html);
      let idx = -1;
      return {
        currentNode: null,
        nextNode() {
          idx++;
          if (idx >= nodes.length) return false;
          this.currentNode = nodes[idx];
          return true;
        },
      };
    },
  };
  try {
    return fn();
  } finally {
    globalThis.document = origDocument;
    globalThis.NodeFilter = origNodeFilter;
  }
}

test("KaTeX 0.19.1 expanded benign corpus renders with zero dropped classes and passes DOM-backed sanitizeMathHtml", () => {
  const benign = [
    ["E = mc^2", false],
    ["\\frac{a+b}{c}", false],
    ["\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}", true],
    ["\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}", true],
    ["\\boxed{x^2 + y^2 = r^2}", true],
    ["\\fcolorbox{red}{yellow}{a+b}", false],
    ["\\sum_{i=1}^{n} x_i \\le \\sqrt[3]{y}", false],
    // Functions emitting MathML U+2061 (function application) & U+2063 (invisible separator)
    ["\\sin x", false],
    ["\\cos\\theta", false],
    ["\\log_2 n", false],
    ["\\lim_{x\\to0}\\frac{\\sin x}{x}=1", true],
    ["\\max(a,b)", false],
    ["\\operatorname{rank}A", false],
    ["\\int\\!\\int f\\,dA", true],
    ["\\det A", false],
    // Layout classes (\neq, \not=, \overbrace, \underbrace, \xcancel, \binom, cases)
    ["a \\neq b", false],
    ["a \\not= b", false],
    ["\\overbrace{a+b+c}^{n}", true],
    ["\\underbrace{a+b+c}_{n}", true],
    ["\\xcancel{x+1}", false],
    ["\\binom{n}{k}", false],
    ["\\begin{cases} x & x > 0 \\\\ 0 & x \\le 0 \\end{cases}", true],
  ];
  const passThroughPurify = {
    addHook() {},
    removeHook() {},
    sanitize(html) { return html; },
  };
  withMiniDom(() => {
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
      // DOM-backed sanitizeMathHtml MUST accept every benign formula (not return null)
      const sanitized = sanitizeMathHtml(html, passThroughPurify);
      assert.ok(sanitized !== null && sanitized.length > 0, `DOM-backed sanitizeMathHtml must pass for: ${tex}`);
      // Verify ZERO KaTeX classes are dropped
      for (const m of html.matchAll(/\bclass="([^"]+)"/g)) {
        const expected = m[1].trim().replace(/\s+/g, " ");
        const cleaned = sanitizeMathClass(m[1]);
        assert.equal(cleaned, expected, `no KaTeX class should be dropped for ${tex} (raw="${m[1]}")`);
      }
      // Verify all emitted style declarations survive sanitizeMathStyle
      for (const m of html.matchAll(/\bstyle="([^"]+)"/g)) {
        const cleaned = sanitizeMathStyle(m[1]);
        assert.ok(cleaned.length > 0, `style="${m[1]}" should survive sanitizeMathStyle for ${tex}`);
      }
    }

    // Negative DOM checks:
    // 1) U+2061 in visual HTML layer (outside .katex-mathml math) MUST be rejected
    assert.equal(
      sanitizeMathHtml('<span class="katex-html">sin\u2061x</span>', passThroughPurify),
      null,
      "U+2061 outside <math> must be rejected",
    );
    // 1b) Bare <math> outside .katex-mathml MUST also reject U+2061
    assert.equal(
      sanitizeMathHtml('<span class="katex-html"><math><mi>sin\u2061x</mi></math></span>', passThroughPurify),
      null,
      "U+2061 inside bare <math> outside .katex-mathml must be rejected",
    );
    // 2) Bidi override U+202E even inside .katex-mathml math MUST be rejected
    assert.equal(
      sanitizeMathHtml('<span class="katex-mathml"><math><mi>a\u202Eb</mi></math></span>', passThroughPurify),
      null,
      "bidi U+202E inside .katex-mathml math must be rejected",
    );
    // 3) U+200B outside <span class="vlist-s"> MUST be rejected
    assert.equal(
      sanitizeMathHtml('<span class="katex-html"><span class="mord">a\u200Bb</span></span>', passThroughPurify),
      null,
      "U+200B outside span.vlist-s must be rejected",
    );
  });

  // Additional adversarial runtime checks: \csname char\endcsname rejected by KaTeX itself
  assert.throws(() => katex.renderToString('\\csname char\\endcsname"202E', {
    output: "htmlAndMathml", throwOnError: true, trust: false, globalGroup: false, maxSize: MATH_MAX_SIZE, maxExpand: MATH_MAX_EXPAND, macros: {},
  }));
});

test("real jsdom + real DOMPurify end-to-end sanitizeMathHtml check (when jsdom is available)", async (t) => {
  const req = createRequire(import.meta.url);
  let JSDOM;
  try {
    const mod = process.env.HARA_TEST_JSDOM_PATH ? req(process.env.HARA_TEST_JSDOM_PATH) : req("jsdom");
    JSDOM = mod.JSDOM;
  } catch {
    t.skip("jsdom is not in Desk dependencies; set HARA_TEST_JSDOM_PATH to run real jsdom + DOMPurify check");
    return;
  }
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const purify = createDOMPurify(dom.window);
  const origDoc = globalThis.document;
  const origNF = globalThis.NodeFilter;
  globalThis.document = dom.window.document;
  globalThis.NodeFilter = dom.window.NodeFilter;
  try {
    for (const tex of ["\\sin x", "\\log_2 n", "\\int\\!\\int f\\,dA", "\\fcolorbox{red}{yellow}{a+b}", "\\overbrace{a+b}^{n}", "a \\neq b"]) {
      const html = katex.renderToString(tex, {
        displayMode: false, output: "htmlAndMathml", throwOnError: true, trust: false, globalGroup: false, strict: "ignore",
        maxSize: MATH_MAX_SIZE, maxExpand: MATH_MAX_EXPAND, macros: {},
      });
      const out = sanitizeMathHtml(html, purify);
      assert.ok(out && out.includes("<math"), `real jsdom+DOMPurify must keep ${tex}`);
    }
    assert.equal(sanitizeMathHtml('<span class="katex-html"><math><mi>sin\u2061x</mi></math></span>', purify), null);
    assert.equal(sanitizeMathHtml('<span class="katex-mathml"><math><mi>a\u202Eb</mi></math></span>', purify), null);
    const badColor = sanitizeMathHtml('<span class="katex-mathml"><math><mpadded mathbackground="url(https://evil.example)" mathcolor="javascript:alert(1)"><mi>x</mi></mpadded></math></span>', purify);
    assert.ok(badColor && !badColor.includes("mathbackground") && !badColor.includes("mathcolor"));
    const goodColor = sanitizeMathHtml('<span class="katex-mathml"><math><mpadded mathbackground="yellow" mathcolor="#7c5cff"><mi>x</mi></mpadded></math></span>', purify);
    assert.ok(goodColor && goodColor.includes('mathbackground="yellow"') && goodColor.includes('mathcolor="#7c5cff"'));
  } finally {
    globalThis.document = origDoc;
    globalThis.NodeFilter = origNF;
    dom.window.close();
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
  for (const attr of ["linethickness", "notation", "minsize", "maxsize", "symmetric", "voffset", "depth", "mathcolor", "mathbackground"]) {
    assert.ok(MATH_ALLOWED_ATTR.includes(attr), `MathML attr ${attr} must be whitelisted`);
  }
  assert.equal(sanitizeMathColor("yellow"), "yellow");
  assert.equal(sanitizeMathColor("#7c5cff"), "#7c5cff");
  assert.equal(sanitizeMathColor("rgb(1, 2, 3)"), "rgb(1, 2, 3)");
  assert.equal(sanitizeMathColor("javascript:alert(1)"), "");
  assert.equal(sanitizeMathColor("url(https://evil.example)"), "");
  assert.equal(sanitizeMathColor("expression(1)"), "");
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
