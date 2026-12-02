import assert from "node:assert/strict";
import test from "node:test";
import { workspaceCodeTooLong, workspaceRichStreamBoundary } from "../src/workspace-rich-markdown.ts";
import { highlightWorkspaceCode } from "../src/workspace-syntax.ts";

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
