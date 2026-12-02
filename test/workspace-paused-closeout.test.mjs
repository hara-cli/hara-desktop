import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { makeT } from "../src/i18n.ts";
import { pausedActionAvailable, readPausedCloseout } from "../src/workspace-paused-closeout.ts";

const runId = "00000000-0000-4000-8000-000000000001";
const row = (overrides = {}) => ({
  runId, attemptId: "00000000-0000-4000-8000-000000000002",
  reason: "deadline", primaryAction: "continue", secondaryActions: ["review"],
  done: ["Known saved step"], artifacts: ["<img src=fixture>"], remaining: ["Next step"], ...overrides,
});

test("paused closeout accepts the scoped projection, including a denied resume", () => {
  const admitted = readPausedCloseout(row(), runId);
  assert.ok(pausedActionAvailable(admitted, "continue"));
  const denied = readPausedCloseout(row({ primaryAction: null }), runId);
  assert.equal(pausedActionAvailable(denied, "continue"), false);
  assert.ok(pausedActionAvailable(denied, "review"));
  for (const invalid of [
    row({ runId: "other" }), row({ reason: "toString" }), row({ attemptId: "invalid" }),
    row({ reason: "repeat_loop", primaryAction: "review", secondaryActions: ["continue"] }),
    row({ reason: "native_prose_only", primaryAction: "continue", secondaryActions: ["reply"] }),
    row({ secondaryActions: ["review", "review"] }), row({ secondaryActions: [] }),
    row({ done: ["a".repeat(501)] }),
  ]) assert.equal(readPausedCloseout(invalid, runId), null);
});

const bundle = await build({
  stdin: { contents: 'export { WorkspacePausedCloseout } from "./src/WorkspacePausedCloseout.tsx";',
    resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "tsx" },
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], write: false,
});
const module = { exports: {} };
new Function("require", "module", "exports", bundle.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);

test("paused cards localize their actions, keep evidence collapsed, and escape its text", () => {
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale);
    const render = (data, resumeDisabled = false) => renderToStaticMarkup(createElement(module.exports.WorkspacePausedCloseout, {
      t, card: readPausedCloseout(data, runId), disabled: false, resumeDisabled, onAction() { throw new Error("render caused an action"); },
    }));
    const deadline = render(row(), true);
    assert.ok(deadline.includes(t("ws.paused.reason.deadline").replaceAll("'", "&#x27;")));
    assert.match(deadline, /aria-expanded="false"/);
    assert.match(deadline, /-evidence" hidden=""/);
    assert.match(deadline, /&lt;img src=fixture&gt;/);
    assert.doesNotMatch(deadline, /<img|\/continue|data-runtime-diagnostic/);
    assert.ok(deadline.includes(`disabled="">${t("ws.paused.action.continue")}`));
    const repeated = render(row({ reason: "repeat_loop", primaryAction: "review", secondaryActions: [] }));
    assert.ok(repeated.includes(t("ws.paused.reason.repeat_loop")));
    assert.equal(repeated.includes(`>${t("ws.paused.action.continue")}</button>`), false);
    const prose = render(row({ reason: "native_prose_only", primaryAction: "reply", secondaryActions: ["continue"] }));
    assert.ok(prose.includes(`class="hs-btn pri">${t("ws.paused.action.reply")}`));
  }
});
