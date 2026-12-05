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

test("document candidate cannot be swallowed by adjacent identical checked-work rows",()=>{
  const same={...report,events:[end(2,"workspace_read"),end(4,"workspace_read")]};
  const details=[2,4].map(endSeq=>({endSeq,ref:{root:grantId,rel:"note.md"}}));
  assert.deepEqual(checkedWork(same,details).rows.map(row=>[row.seq,row.count]),[[2,2]]);
  for(const seq of [2,4]){
    const checked=checkedWork(same,details,[],[],new Set([seq]));
    assert.deepEqual(checked.rows.map(row=>[row.seq,row.count]),[[2,1],[4,1]]);
    assert.equal(checked.counts.read,2);
  }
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

const bashEvent = (seq, call, phase, outcome = null) => ({ ...end(seq, "bash"), call, phase, outcome, source: "native_event" });
const commandReport = { ...report, runtime: { id: "codex" }, events: [
  ...report.events, bashEvent(11, 11, "start"), bashEvent(12, 12, "start"),
  bashEvent(13, 12, "end", "error"), bashEvent(14, 11, "end", "completed"),
  bashEvent(15, 15, "start"), bashEvent(16, 15, "end", "error"),
  bashEvent(17, 17, "start"), bashEvent(18, 17, "end", "completed"),
  bashEvent(19, 19, "start"), end(20, "bash"),
] };
const command = (startSeq, exit = 0, cmd = "npm test") => ({
  startSeq, cmd, dir: ".", end: "exit", exit, show: true, copyable: true,
});
const commandInput = () => ({ ...input(), commands: [command(11), command(12, 124), command(17)] });

test("admitted Codex cards suppress just their paired end events, even when parallel exits settle out of order", () => {
  const wire = commandInput();
  const value = parseConversationWork(wire, commandReport, true, true);
  assert.deepEqual(value.commands.map(({ startSeq, endSeq, exit }) => [startSeq, endSeq, exit]), [[11, 14, 0], [12, 13, 124], [17, 18, 0]]);
  assert.deepEqual(value.changeSet, wire.changeSet);
  assert.deepEqual(value.tools, wire.tools);
  const baseline = checkedWork(commandReport, value.tools);
  const checked = checkedWork(commandReport, value.tools, value.commands);
  assert.equal(baseline.counts.command, 5);
  assert.equal(checked.counts.command, 2);
  assert.equal(checked.failures, baseline.failures - 1);
  assert.deepEqual(checked.rows.filter(row => row.action === "command").map(row => row.seq), [16, 20]);
  assert.ok(checked.rows.some(row => row.seq === 2 && row.detail.ref));
  assert.equal(parseConversationWork(wire, commandReport, true), null);
  assert.deepEqual(parseConversationWork(input(), commandReport, true, true), input());
});

test("command parsing rejects surplus fields, wrong terminal evidence and unscoped or non-plain metadata", () => {
  const one = command(11);
  const malformed = [
    [], [one, command(12, 124), command(15, 137), command(17)], [one, one], [command(17), one],
    [{ ...one, tail: [] }], [{ ...one, omitted: 0 }], [{ ...one, endSeq: 14 }], [{ ...one, show: false }],
    [{ ...one, end: "timeout" }], [{ ...one, exit: -1 }], [{ ...one, exit: 2147483648 }], [{ ...one, exit: 1.1 }],
    [{ ...one, exit: 1 }], [command(12, 0)], [command(14)], [command(19)], [command(20)],
    [{ ...one, dir: "../private" }], [{ ...one, dir: "/private" }], [{ ...one, dir: "C:\\private" }],
    [{ ...one, dir: ".ssh" }], [{ ...one, dir: "secrets" }], [{ ...one, dir: undefined }],
    [{ ...one, cmd: " " }], [{ ...one, cmd: "npm test\n" }], [{ ...one, cmd: "safe\u202E" }],
    [{ ...one, cmd: CHAT_WORK_HIDDEN + " suffix" }], [{ ...one, cmd: CHAT_WORK_HIDDEN }], [{ ...one, cmd: "測".repeat(201) }],
  ];
  for (const commands of malformed) {
    assert.equal(parseConversationWork({ ...input(), commands }, commandReport, true, true), null, JSON.stringify(commands));
  }
  for (const wrong of [
    { ...commandReport, runtime: { id: "pi" } },
    { ...commandReport, attemptId: grantId },
    { ...commandReport, state: "running" },
    { ...commandReport, events: commandReport.events.map(row => row.seq === 14 ? { ...row, source: "host" } : row) },
    { ...commandReport, events: commandReport.events.map(row => row.seq === 14 ? { ...row, call: 10 } : row) },
    { ...commandReport, events: commandReport.events.map(row => row.seq === 14 ? { ...row, outcome: "cancelled" } : row) },
    { ...commandReport, events: [...commandReport.events, bashEvent(23, 11, "end", "completed")] },
  ]) assert.equal(parseConversationWork({ ...input(), commands: [one] }, wrong, true, true), null);
  for (const fields of [{ dir: "tools/Nested folder", cmd: "測".repeat(200) }, { cmd: CHAT_WORK_HIDDEN, copyable: false }]) {
    const value = parseConversationWork({ ...input(), commands: [{ ...one, ...fields }] }, commandReport, true, true);
    assert.equal(value.commands[0].cmd, fields.cmd);
  }
  const max = { ...commandReport, events: commandReport.events.map(row => row.seq === 14 ? { ...row, outcome: "error" } : row) };
  assert.equal(parseConversationWork({ ...input(), commands: [{ ...one, exit: 2147483647 }] }, max, true, true).commands[0].exit, 2147483647);
});

test("commands use collapsed text-only cards, display nonzero exit codes and never offer copy for masked text", async () => {
  const require = createRequire(import.meta.url);
  const root = fileURLToPath(new URL("../", import.meta.url));
  const bundle = await build({ stdin: { contents: 'export { WorkspaceCommandCard } from "./src/WorkspaceCommandCard.tsx";',
    resolveDir: root, loader: "tsx" }, bundle: true, format: "cjs", platform: "node", jsx: "automatic",
    external: ["react"], loader: { ".css": "empty" }, write: false });
  const mod = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(require, mod, mod.exports);
  const { createElement } = require("react"), { renderToStaticMarkup } = require("react-dom/server");
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale);
    const render = fields => renderToStaticMarkup(createElement(mod.exports.WorkspaceCommandCard, { command: { endSeq: 14, ...command(11), ...fields }, t }));
    const done = render({ cmd: "echo '<img src=http://127.0.0.1:9/canary>'" });
    assert.match(done, /aria-expanded="false"/);
    assert.match(done, /&lt;img /);
    assert.doesNotMatch(done, /<img|<iframe|<pre/);
    assert.ok(done.includes(t("ws.commandCard.copy")));
    const failed = render({ exit: 137, copyable: false });
    assert.ok(failed.includes(t("ws.commandCard.failed", { code: 137 })));
    assert.doesNotMatch(failed, /wsd-command-copy|<pre/);
    const masked = render({ exit: 1, cmd: CHAT_WORK_HIDDEN, copyable: false });
    assert.ok(masked.includes(t("ws.changeCard.hidden")));
    assert.doesNotMatch(masked, /HIDDEN|wsd-command-copy|<pre/);
  }
});
