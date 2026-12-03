import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { transcriptBlocks } from "../src/workspace-shell-state.ts";
import { makeT } from "../src/i18n.ts";
const assistant = (tools, text = "") => ({ role: "assistant", text, tools });
const result = (id, content, isError = false) => ({ role: "tool", results: [{ id, name: "workspace_read", content, isError }] });
const history = [{ role: "user", content: "Three checks" }, assistant(["one"]), result("same-id", "first"),
  assistant(["two", "three"]), result("same-id", "second <script>local only</script>", true)];
test("adjacent operation batches share one count while retaining ordered results and errors", () => {
  const before = JSON.stringify(history), blocks = transcriptBlocks(history);
  assert.equal(blocks.length, 2); assert.equal(blocks[1].kind, "execution"); assert.equal(blocks[1].count, 3);
  assert.deepEqual(blocks[1].results.map(row => row.result.content), ["first", "second <script>local only</script>"]);
  assert.equal(blocks[1].results[1].result.isError, true);
  assert.equal(new Set(blocks[1].results.map(row => row.key)).size, 2, "result keys stay unique when upstream IDs repeat");
  assert.equal(JSON.stringify(history), before);
});
test("visible assistant replies and user turns separate operations, including pending calls", () => {
  const blocks = transcriptBlocks([...history, assistant(["four"], "New explanation"), result("four", "fourth"),
    { role: "user", content: "Next task" }, assistant(["pending"])]);
  assert.deepEqual(blocks.map(row => row.kind), ["message", "execution", "message", "execution", "message", "execution"]);
  assert.deepEqual(blocks.filter(row => row.kind === "execution").map(row => row.count), [3, 1, 1]);
  assert.equal(blocks.at(-1).results.length, 0, "a pending operation still contributes to the count");
});
const require = createRequire(import.meta.url), root = fileURLToPath(new URL("../", import.meta.url));
const bundled = await build({ stdin: { contents: 'export { Transcript, ApprovalCard } from "./src/WorkspaceLocalDev.tsx";', resolveDir: root, loader: "tsx" },
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], loader: { ".css": "empty", ".svg": "dataurl" }, write: false });
const module = { exports: {} }; new Function("require", "module", "exports", bundled.outputFiles[0].text)(require, module, module.exports);
const { createElement } = require("react"), { renderToStaticMarkup } = require("react-dom/server");
test("group chat retains its escaped error details while private chat hides raw tool output", () => {
  for (const [locale, label] of [["en", "3 operations · "], ["zh-Hans", "3 个操作 · "], ["zh-Hant", "3 個操作 · "]]) {
    const render = (detailed, showAuthor = true) => renderToStaticMarkup(createElement(module.exports.Transcript, { history, t: makeT(locale), detailed, showAuthor }));
    const html = render(false);
    assert.equal((html.match(/<details class="wsd-execution"/g) ?? []).length, 1); assert.equal(html.includes(label), true);
    assert.equal(html.includes('open=""'), false); assert.equal(html.includes('class="is-error"'), true);
    assert.equal(html.includes("&lt;script&gt;local only&lt;/script&gt;"), true); assert.equal(html.includes("<script>"), false);
    assert.equal(render(true).includes('open=""'), true);
    assert.doesNotMatch(render(true, false), /wsd-execution|local only/);
  }
});
test("brief hides successful operation groups while detailed mode retains an open disclosure", () => {
  const success = [{ role: "user", content: "Check" }, assistant(["read"]), result("read", "safe receipt")];
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const props = { history: success, t: makeT(locale), showAuthor: true };
    const brief = renderToStaticMarkup(createElement(module.exports.Transcript, { ...props, detailed: false }));
    assert.equal(brief.includes("wsd-execution"), false);
    assert.equal(brief.includes("safe receipt"), false);
    assert.equal(brief.includes(makeT(locale)("ws.execution.details")), false);
    const detailed = renderToStaticMarkup(createElement(module.exports.Transcript, { ...props, detailed: true }));
    assert.match(detailed, /<details class="wsd-execution" open="">/);
    assert.match(detailed, /safe receipt/);
  }
});

test("brief shows a read-only settled approval card for declined/expired/aborted agent_create", () => {
  const settle = (state) => ({ role: "tool", results: [{ id: `create-${state}`, name: "agent_create",
    content: JSON.stringify({ created: false, humanConfirmed: false, approvalState: state, displayName: "Coder" }), isError: false }] });
  for (const [locale, declinedNeedle, expiredNeedle, abortedNeedle] of [
    ["en", "Invite for Coder was declined", "Invite for Coder expired", "Invite for Coder was interrupted"],
    ["zh-Hans", "已取消邀请 Coder", "邀请 Coder 已过期", "邀请 Coder 已中断"],
    ["zh-Hant", "已取消邀請 Coder", "邀請 Coder 已過期", "邀請 Coder 已中斷"],
  ]) {
    const t = makeT(locale);
    for (const [state, needle] of [["declined", declinedNeedle], ["expired", expiredNeedle], ["aborted", abortedNeedle]]) {
      const history = [{ role: "user", content: "Create" }, assistant(["agent_create"]), settle(state)];
      const brief = renderToStaticMarkup(createElement(module.exports.Transcript, { history, t, detailed: false }));
      assert.match(brief, /wsd-approval-settled/);
      assert.match(brief, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.equal(brief.includes("wsd-card-actions"), false, "settled card has no confirm/decline buttons");
      assert.equal(brief.includes("wsd-execution"), false, "brief does not bury settle inside ops disclosure");
      assert.equal(brief.includes('"approvalState"'), false, "raw JSON stays out of brief settle card");
    }
    const created = [{ role: "user", content: "Create" }, assistant(["agent_create"]),
      { role: "tool", results: [{ id: "ok", name: "agent_create",
        content: JSON.stringify({ created: true, humanConfirmed: true, approvalState: "consumed", agent: { profile: { displayName: "Coder" } } }), isError: false }] }];
    const okBrief = renderToStaticMarkup(createElement(module.exports.Transcript, { history: created, t, detailed: false }));
    assert.equal(okBrief.includes("wsd-approval-settled"), false);
    assert.equal(okBrief.includes("wsd-execution"), false);
  }
});
// Node has no DOM for DOMPurify, so Md would fall back to plain text; a pass-through stub isolates the marked wiring.
const purifyStub = { name: "purify-stub", setup(b) { b.onResolve({ filter: /^dompurify$/ }, () => ({ path: "dompurify", namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default { sanitize: html => html };", loader: "js" })); } };
const mdBundle = await build({ stdin: { contents: 'export { Transcript } from "./src/WorkspaceLocalDev.tsx";', resolveDir: root, loader: "tsx" }, plugins: [purifyStub],
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], loader: { ".css": "empty", ".svg": "dataurl" }, write: false });
const mdModule = { exports: {} }; new Function("require", "module", "exports", mdBundle.outputFiles[0].text)(require, mdModule, mdModule.exports);
test("assistant bubbles render Markdown while user bubbles stay plain text", () => {
  const reply = "我是 **Hara 同事**。\n\n- 写代码\n- 查资料\n\n| 能力 | 状态 |\n|---|---|\n| 对话 | 可用 |";
  const html = renderToStaticMarkup(createElement(mdModule.exports.Transcript, { history: [{ role: "user", content: "**hi**" }, assistant([], reply)], t: makeT("zh-Hans") }));
  const agentBubble = html.slice(html.indexOf("is-agent"));
  assert.match(agentBubble, /<div class="md md-rich">/); assert.match(agentBubble, /<strong>Hara 同事<\/strong>/);
  assert.match(agentBubble, /<ul>\s*<li>写代码<\/li>/); assert.match(agentBubble, /<table>[\s\S]*<th>能力<\/th>[\s\S]*<td>可用<\/td>/);
  assert.equal(agentBubble.includes("**"), false); assert.equal(agentBubble.includes("|---|"), false);
  assert.match(html, /<div class="hs-bub wsd-bubble">\*\*hi\*\*<\/div>/, "user input is not interpreted as Markdown");
});
test("Soft Dark bubble CSS resets pre-wrap and styles Markdown without App.css", async () => {
  const { readFile } = await import("node:fs/promises"), css = await readFile(new URL("../src/workspace-local-dev.css", import.meta.url), "utf8");
  assert.match(css, /\.hs \.hs-bub \.md \{ white-space:normal; \}/);
  for (const selector of ["ul", "table", "th", "pre", "code", "blockquote", "a"]) assert.match(css, new RegExp(`\\.hs \\.hs-bub \\.md ${selector}\\b`));
});


test("actual external approval cards identify the one-call boundary, action and escaped target in three locales", () => {
  const model = { async respond() {}, getSnapshot: () => ({ workspace: null }) };
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) for (const action of ["read", "exec"]) {
    const t = makeT(locale), card = { id: "synthetic-call", kind: "extension_call", draft: { sourceName: "Synthetic MCP", toolName: "fixture_read", target: '<script>synthetic only</script>', action } };
    const html = renderToStaticMarkup(createElement(module.exports.ApprovalCard, { card, model, t }));
    for (const key of ["ws.extensionApproval.label", "ws.extensionApproval." + action, "ws.extensionApproval.boundary", "ws.extensionApproval.confirm", "ws.extensionApproval.decline"]) assert.ok(html.includes(t(key)), key);
    assert.ok(html.includes("Synthetic MCP / fixture_read")); assert.ok(html.includes("&lt;script&gt;synthetic only&lt;/script&gt;")); assert.equal(html.includes("<script>"), false);
    assert.equal(html.includes(t("ws.approval.runtime")), false); assert.equal((html.match(/<button/g) ?? []).length, 2);
    const disabled = renderToStaticMarkup(createElement(module.exports.ApprovalCard, { card, model, t, disabled: true }));
    assert.equal((disabled.match(/<button[^>]*disabled/g) ?? []).length, 2);
  }
});


test("old internal user reminders stay hidden without altering original history indices or ordinary user text",()=>{
 const rows=[{role:"user",content:"visible current request"},{role:"user",content:"<system-reminder>PRIVATE-HOST-FEEDBACK</system-reminder>"},assistant([],"visible reply"),{role:"user",content:"Explain how a <system-reminder> tag works"}];
 const before=JSON.stringify(rows),blocks=transcriptBlocks(rows);assert.deepEqual(blocks.map(row=>row.index),[0,2,3]);
 for(const locale of ["en","zh-Hans","zh-Hant"]){const html=renderToStaticMarkup(createElement(module.exports.Transcript,{history:rows,t:makeT(locale)}));assert.doesNotMatch(html,/PRIVATE-HOST-FEEDBACK/);assert.match(html,/visible current request/);assert.match(html,/Explain how/);}
 assert.equal(JSON.stringify(rows),before);
});

test("checked work appears collapsed above only the matching final private reply in all three locales", () => {
  const chat = [{ role: "user", content: "first question" }, assistant([], "Earlier reply"),
    { role: "user", content: "second question" }, assistant([], "Provisional reply"), assistant([], "Matched final reply")];
  const stage = { state: "completed", historyStart: 4, workspaceId: "space", resourceGeneration: "generation", agentId: "agent",
    sessionId: "session", runId: "run", attemptId: "attempt", events: [{ seq: 1, kind: "tool_call", phase: "end",
      toolName: "read_file", targetLabel: "safe.md", outcome: "completed" }] };
  for (const [locale, expected] of [["en", "Read 1 file"], ["zh-Hans", "读了 1 个文件"], ["zh-Hant", "讀了 1 個檔案"]]) {
    const props = { locale, history: chat, historyOffset: 2, stages: [stage], t: makeT(locale) };
    const render = extra => renderToStaticMarkup(createElement(module.exports.Transcript, { ...props, ...extra }));
    const html = render();
    assert.equal((html.match(/class="wsd-checked-work"/g) ?? []).length, 1);
    const finalArticle = html.split("<article").at(-1);
    assert.ok(finalArticle.includes(expected));
    assert.ok(finalArticle.indexOf(expected) < finalArticle.indexOf('class="md-message-viewport'));
    assert.match(html, /class="wsd-checked-work-summary" aria-expanded="false" aria-controls="[^"]+"/);
    assert.doesNotMatch(html, /safe\.md|read_file/);
    for (const overrides of [{ showAuthor: true }, { stages: [] }, { conversation: { state: "running", runId: "run" } },
      { stages: [{ ...stage, historyStart: 9 }] }, { stages: [{ ...stage, events: [] }] }]) {
      assert.doesNotMatch(render(overrides), /wsd-checked-work/);
    }
  }
});
