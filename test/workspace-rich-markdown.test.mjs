import assert from "node:assert/strict";
import test from "node:test";
import { marked } from "marked";
import { workspaceRichStreamBoundary, workspaceRichStreamSections } from "../src/workspace-rich-markdown.ts";
import { highlightWorkspaceCode } from "../src/workspace-syntax.ts";
import { MAX_WORKSPACE_CODE_BYTES, requestWorkspaceSyntax, workspaceCodeTooLong } from "../src/workspace-syntax-client.ts";

test("the coloring budget counts UTF-8 bytes, lines, and individual line length", () => {
  const within = "x".repeat(4096);
  assert.equal(workspaceCodeTooLong(within, [within]), false);
  const unicode = "界".repeat(1366);
  assert.equal(workspaceCodeTooLong(unicode, [unicode]), true);
  const long = Array(129).fill(within);
  assert.equal(workspaceCodeTooLong(long.join("\n"), long), true);
  const many = Array(10_001).fill("");
  assert.equal(workspaceCodeTooLong(many.join("\n"), many), true);
});

test("streaming Markdown leaves incomplete fences and tables in the literal suffix", () => {
  const open = "Before\n\n```js\nconst n = 1;\n";
  const closed = open + "```\n\n";
  assert.equal(workspaceRichStreamBoundary(open), 0);
  assert.equal((closed + "After").slice(0, workspaceRichStreamBoundary(closed + "After")).trimEnd(), closed.trimEnd());
  assert.equal((closed + "~~~py\nvalue = 3").slice(0, workspaceRichStreamBoundary(closed + "~~~py\nvalue = 3")).trimEnd(), closed.trimEnd());
  assert.equal(workspaceRichStreamBoundary("hello | world"), 0);
  const table = "| Name | Count |\n| --- | --- |\n| A | 23 |";
  assert.equal(workspaceRichStreamBoundary(table), 0);
  assert.equal(workspaceRichStreamBoundary(table + "\n"), 0);
  assert.equal((table + "\n\nAfter").slice(0, workspaceRichStreamBoundary(table + "\n\nAfter")).trimEnd(), table);
});


test("streamed completions keep existing section content stable and the eight-diagram limit per reply", () => {
  const first = "Before\n\n~~~mermaid\nflowchart TD\nFirst\n~~~";
  const second = "After\n\n~~~mermaid\nflowchart LR\nSecond\n~~~";
  const materialized = value => workspaceRichStreamSections(value.slice(0, workspaceRichStreamBoundary(value)));
  const previous = materialized(first);
  const proseOnly = materialized(first + "\n\n" + second.slice(0, -3));
  const combined = materialized(first + "\n\n" + second);
  assert.equal(previous.length, 1);
  assert.equal(proseOnly.length, 1);
  assert.equal(combined.length, 2);
  assert.equal(previous[0].text, proseOnly[0].text);
  assert.equal(previous[0].text, combined[0].text);
  assert.equal(previous[0].renderingKey, combined[0].renderingKey);
  assert.deepEqual(materialized((first + "\n\n").repeat(9)).map(section => section.diagrams),
    [...Array(8).fill(true), false]);
});

test("separate streamed Markdown roots retain references from the whole committed prefix", () => {
  const prefix = "[Across][dest]\n\n~~~js\nfirst\n~~~\n\n[dest]: https://example.test\n\n~~~js\nsecond\n~~~";
  const sections = workspaceRichStreamSections(prefix);
  assert.equal(sections.length, 2);
  assert.match(marked.parser(sections[0].tokens), /<a href="https:\/\/example\.test">Across<\/a>/);
  const noDefinition = workspaceRichStreamSections(prefix.replace("[dest]: https://example.test\n\n", ""));
  assert.notEqual(sections[0].renderingKey, noDefinition[0].renderingKey);
  const unusedDefinition = workspaceRichStreamSections(prefix.replace("[dest]:", "[other]:"));
  assert.equal(unusedDefinition[0].renderingKey, noDefinition[0].renderingKey);
});

test("syntax coloring preserves all source text and returns only fixed semantic categories", async () => {
  const source = 'const n: number = 42;\n// comment <img src="https://fixture.invalid">\nconsole.log("hello");';
  const lines = await highlightWorkspaceCode(source, "ts");
  assert.equal(lines.map(line => line.map(token => token.content).join("")).join("\n"), source);
  const used = new Set(lines.flat().map(token => token.category));
  for (const required of ["keyword", "number", "comment", "string"]) assert.ok(used.has(required));
  assert.deepEqual([...used].filter(category => category && !["keyword", "string", "number", "comment", "function", "type"].includes(category)), []);
  assert.equal(await highlightWorkspaceCode("fixture", "toString"), null);
  assert.equal(await highlightWorkspaceCode("fixture", "../../app"), null);
});

class FixtureWorker {
  static instances = [];
  onmessage = null;
  requests = [];
  terminated = false;
  constructor(url, options) {
    assert.equal(url.pathname.endsWith("/workspace-syntax-worker.ts"), true);
    assert.equal(options.type, "module");
    FixtureWorker.instances.push(this);
  }
  postMessage(request) { this.requests.push(request); }
  terminate() { this.terminated = true; }
  answer(lines) { this.onmessage?.({ data: { id: this.requests.at(-1).id, lines } }); }
}

test("a stalled worker ends at the budget and its queued neighbor gets a new worker", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const saved = globalThis.Worker;
  globalThis.Worker = FixtureWorker;
  try {
    const scope = new AbortController();
    const stalled = requestWorkspaceSyntax("fixture stalled job", "sql", scope.signal);
    const next = requestWorkspaceSyntax("const n = 1", "ts", scope.signal);
    const first = FixtureWorker.instances.at(-1);
    assert.equal(first.requests.length, 1);
    t.mock.timers.tick(1_499);
    assert.equal(first.terminated, false);
    t.mock.timers.tick(1);
    assert.equal(first.terminated, true);
    assert.equal(await stalled, null);
    const second = FixtureWorker.instances.at(-1);
    assert.notEqual(first, second);
    assert.equal(second.requests[0].language, "ts");
    first.answer([[{ content: "late" }]]);
    second.answer([[{ content: "const", category: "keyword" }]]);
    assert.deepEqual(await next, [[{ content: "const", category: "keyword" }]]);
    const last = requestWorkspaceSyntax("queued", "ts", scope.signal);
    scope.abort();
    assert.equal(await last, null);
    assert.equal(second.terminated, true);
  } finally { globalThis.Worker = saved; }
});

test("aborting a document cancels active and queued blocks without respawning workers for the old scope", async () => {
  const saved = globalThis.Worker;
  globalThis.Worker = FixtureWorker;
  try {
    const scope = new AbortController();
    const count = FixtureWorker.instances.length;
    const prompts = Array.from({ length: 18 }, (_, i) => requestWorkspaceSyntax(`value ${i}`, "ts", scope.signal));
    assert.equal(await prompts.at(-1), null, "only one active and sixteen waiting");
    assert.equal(FixtureWorker.instances.length, count + 1);
    scope.abort();
    assert.deepEqual(await Promise.all(prompts), Array(18).fill(null));
    assert.equal(FixtureWorker.instances.length, count + 1);
    assert.equal(FixtureWorker.instances.at(-1).terminated, true);
  } finally { globalThis.Worker = saved; }
});

test("highlighting declines a token stream large enough to cause a big DOM update", async () => {
  const code = Array.from({ length: 3_000 }, () => 'console.log("fixture", 42);').join("\n");
  assert.equal(workspaceCodeTooLong(code, code.split("\n")), false);
  assert.equal(await highlightWorkspaceCode(code, "js"), null);
});

test("adversarial model fences over the coloring budget never reach a Worker", async () => {
  const saved = globalThis.Worker;
  globalThis.Worker = FixtureWorker;
  try {
    const signal = new AbortController().signal;
    const workerCount = FixtureWorker.instances.length;
    const longLine = "/*界*/".repeat(600);
    const shortLines = Array(1024).fill("/* fixture repeated token */".repeat(24)).join("\n");
    assert(longLine.length < 4096);
    assert(Buffer.byteLength(longLine, "utf8") > 4096);
    assert(Math.max(...shortLines.split("\n").map(line => line.length)) < 4096);
    assert(shortLines.length > MAX_WORKSPACE_CODE_BYTES);
    for (const source of [longLine, shortLines]) {
      assert.equal(await requestWorkspaceSyntax(source, "sql", signal), null);
    }
    assert.equal(FixtureWorker.instances.length, workerCount);
  } finally { globalThis.Worker = saved; }
});
