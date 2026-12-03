import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { makeT } from "../src/i18n.ts";
import { CHAT_WORK_HIDDEN, chatWorkReferenceId, chatWorkUnifiedDiff, parseConversationWork } from "../src/workspace-chat-work.ts";
import { checkedWork } from "../src/workspace-live-trace.ts";

const attemptId = "10000000-0000-4000-8000-000000000001";
const grantId = "20000000-0000-4000-8000-000000000001";
const otherGrantId = "20000000-0000-4000-8000-000000000002";
const end = (seq, toolName, extra = {}) => ({ kind: "tool_call", phase: "end", source: "host", outcome: "completed",
  seq, toolName, parentSeq: null, parallelGroup: null, targetLabel: "note.md", ...extra });
const report = { state: "completed", attemptId, events: [end(2, "workspace_read"), end(4, "workspace_memory_search"),
  end(6, "workspace_read"), end(8, "workspace_read", { outcome: "error" }), end(10, "workspace_read", { source: "native" })] };
const changedFile = () => ({ root: "a".repeat(64), rel: "doc/Read me.md", kind: "modify", adds: 1, dels: 1,
  hunks: [{ oldStart: 1, newStart: 1, lines: [["-", "old"], ["+", "<img src=http://127.0.0.1:9/canary>"], [" ", "end"]] }] });
const input = () => ({ version: 1, attemptId, tools: [
  { endSeq: 2, ref: { root: grantId, rel: "doc/note.md" } },
  { endSeq: 4, query: CHAT_WORK_HIDDEN },
  { endSeq: 6, ref: { root: otherGrantId, rel: "nested/note.md" } },
], changeSet: { files: [changedFile()], moreFiles: 0, copyable: true } });

test("closed work receipt uses only same-attempt completed Host tool events and an explicit P2 capability", () => {
  const expected = input(), parsed = parseConversationWork(expected, report, true);
  assert.deepEqual(parsed, expected);
  assert.notEqual(parsed, expected);
  assert.equal(parseConversationWork(expected, report, false), null);
  const withoutFiles = { ...expected, tools: [{ endSeq: 4, query: "local notes" }] };
  assert.deepEqual(parseConversationWork(withoutFiles, report, false), withoutFiles);
  assert.equal(parseConversationWork(expected, { ...report, state: "failed" }, true), null);
  assert.equal(parseConversationWork(expected, { ...report, attemptId: otherGrantId }, true), null);
  for (const seq of [0, 3, 4, 8, 10]) {
    const value = { ...expected, tools: [{ endSeq: seq, ref: expected.tools[0].ref }] };
    assert.equal(parseConversationWork(value, report, true), null, String(seq));
  }
  const read = expected.tools[0];
  for (const rel of ["../note.md", "x//note.md", "/note.md", "x\\note.md", "a/.env", "credentials.json",
    "a/../b", "a/%2e%2e/b", "x/a.key", "a/hi\u202E.md", "a/hi\uD800.md", "a/hi. ", "字".repeat(171)]) {
    assert.equal(parseConversationWork({ ...expected, tools: [{ ...read, ref: { ...read.ref, rel } }] }, report, true), null, rel);
  }
  for (const query of [CHAT_WORK_HIDDEN + "x", "bad\u200d", "../path", "C：／private", "a".repeat(81)]) {
    assert.equal(parseConversationWork({ ...expected, tools: [{ endSeq: 4, query }] }, report, true), null, query);
  }
  assert.deepEqual(parseConversationWork(withoutFiles, report, false)?.tools, [{ endSeq: 4, query: "local notes" }]);
  assert.equal(chatWorkReferenceId({ referenceId: grantId }), grantId);
  assert.equal(chatWorkReferenceId({ referenceId: grantId, path: "/canary" }), null);
  assert.equal(chatWorkReferenceId({ referenceId: "not-opaque" }), null);
});

test("work card rejects unknown keys, count mismatches, hidden hunks and excessive input", () => {
  const mutations = [
    value => { value.commands = []; },
    value => { value.tools[0].nativePath = "/canary"; },
    value => { value.tools[1].endSeq = 2; },
    value => { value.tools[0].ref.grantRevision = 2; },
    value => { value.changeSet.outside = false; },
    value => { value.changeSet.files.push(changedFile()); },
    value => { value.changeSet.files[0].adds = 2; },
    value => { value.changeSet.files[0].omitted = "secret"; },
    value => { value.changeSet.files[0].hunks[0].lines[1][1] += "\r"; },
    value => { value.changeSet.files[0].hunks[0].lines[1][1] = "a".repeat(256 * 1024); },
    value => { value.changeSet.files[0].hunks[0].lines.push(...Array.from({ length: 398 }, () => [" ", ""])); },
    value => { value.changeSet.files[0].hunks[0].unknown = true; },
    value => { value.changeSet.files[0].hunks[0].oldStart = 0; },
    value => { value.changeSet.files[0].hunks.push({ oldStart: 1, newStart: 1, lines: [[" ", "old"]] }); },
    value => { value.changeSet.files[0].root = grantId; },
    value => { value.changeSet.moreFiles = 1; },
  ];
  for (const mutate of mutations) {
    const value = input();
    mutate(value);
    assert.equal(parseConversationWork(value, report, true), null, mutate.toString());
  }
  const parsed = parseConversationWork(input(), report, true);
  assert.match(chatWorkUnifiedDiff(parsed.changeSet), /^--- a\/doc\/Read me\.md\t\n\+\+\+ b\/doc\/Read me\.md\t\n@@ -1,2 \+1,2 @@\n-old/);
});

test("same-basename references in distinct grants stay separate; revocation can render the W1 rows", () => {
  const good = parseConversationWork(input(), report, true);
  const rows = checkedWork(report, good.tools).rows;
  assert.deepEqual(rows.filter(row => row.detail?.ref).map(row => [row.seq, row.detail.ref.root]), [[2, grantId], [6, otherGrantId]]);
  assert.equal(checkedWork(report).rows.some(row => row.detail?.ref), false);
});

test("all file hunks are collapsed and omitted files have no hunk or copy affordance", async () => {
  const require = createRequire(import.meta.url);
  const root = fileURLToPath(new URL("../", import.meta.url));
  const bundle = await build({ stdin: { contents: 'export { WorkspaceChangeCard } from "./src/WorkspaceChangeCard.tsx";',
    resolveDir: root, loader: "tsx" }, bundle: true, format: "cjs", platform: "node", jsx: "automatic",
    external: ["react"], loader: { ".css": "empty" }, write: false });
  const mod = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(require, mod, mod.exports);
  const { createElement } = require("react"), { renderToStaticMarkup } = require("react-dom/server");
  const changes = { ...input().changeSet, copyable: false, files: [changedFile(), ...["large", "binary", "secret", "outside"].map((omitted, index) =>
    ({ root: "a".repeat(64), rel: `fixture-${index}.txt`, kind: "modify", adds: null, dels: null, omitted }))] };
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), render = changes => renderToStaticMarkup(createElement(mod.exports.WorkspaceChangeCard, { changes, t }));
    const html = render(parseConversationWork({ ...input(), changeSet: changes }, report, true).changeSet);
    assert.equal((html.match(/aria-expanded="false"/g) ?? []).length, 1);
    assert.equal((html.match(/class="wsd-change-omitted"/g) ?? []).length, 4);
    assert.doesNotMatch(html, /127\.0\.0\.1|<img|wsd-change-copy/);
    assert.match(render(input().changeSet), /wsd-change-copy/);
  }
});
