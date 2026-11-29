import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { makeT } from "../src/i18n.ts";
import { WorkspaceDevModel } from "../src/workspace-dev-state.ts";
import { FOLDER_ACCESS_CAPABILITY, FOLDER_GRANTS_CAPABILITY, folderGrantView, parseFolderAccessRequest } from "../src/workspace-folder-grants.ts";

const id = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const request = { id: id(1), kind: "folder_access", scope: "read", source: { kind: "unverified_context" },
  requestedAt: "2026-11-29T15:02:00.000Z", path: "/Users/fixture/meeting notes",
  choices: ["allow_task", "allow_kept", "change_folder", "decline"] };
const entry = { id: id(2), path: request.path, createdAt: request.requestedAt, source: "request", status: "ready", lifetime: "task", access: "read" };
const grantView = { grants: [entry], revision: 2 };

function fixture(capabilities, selected = "colleague") {
  const calls = [];
  const colleague = { agentId: "colleague", agentEpoch: 4, kind: "colleague", state: "active",
    identity: { displayName: "Lena" }, runtime: { id: "pi", label: "Pi", available: true } };
  const main = { ...colleague, agentId: "main", kind: "main" };
  const snapshot = { workspaceId: "A", resourceGeneration: id(5), label: "Fixture", syntheticOnly: true, selectedAgentId: selected,
    agents: [main, colleague], approvals: [], connections: { defaultConnectionId: "synthetic", connections: [] },
    conversation: { revision: 3, state: "running", runId: id(3), sessionId: id(4), history: [], folderAccessRequest: request } };
  const model = new WorkspaceDevModel({
    supportsCapability: capability => capabilities.includes(capability),
    async request(method, params) {
      calls.push({ method, params });
      if (method === "workspace.list") return { syntheticOnly: true, revision: 2, workspaces: [{ workspaceId: "A", active: true }] };
      if (method.startsWith("workspace.folder-grants.")) return grantView;
      if (method === "workspace.folder-access.respond") return { state: params.decision === "change_folder" ? "review" : "granted" };
      return { ...snapshot, selectedAgentId: params.agentId ?? selected };
    },
  });
  return { model, calls, snapshot, ready: () => model.selectWorkspace("A") };
}

test("folder requests accept only approved read actions and canonical absolute display paths", () => {
  assert.equal(parseFolderAccessRequest(request).path, request.path);
  assert.equal(parseFolderAccessRequest({ ...request, path: "/Users/fixture/../notes" }), null);
  assert.equal(parseFolderAccessRequest({ ...request, path: "/Users/fixture/meeting\nnotes" }), null);
  assert.equal(parseFolderAccessRequest({ ...request, scope: "write" }), null);
  assert.equal(parseFolderAccessRequest({ ...request, choices: ["allow_task", "allow_kept", "change_folder", "other"] }), null);
  assert.deepEqual(parseFolderAccessRequest({ ...request, source: { kind: "user_message", messageId: id(9), text: "do not project" } }).source,
    { kind: "user_message", messageId: id(9) });
  assert.deepEqual(folderGrantView({ ...grantView, grants: [{ ...entry, secret: "not projected" }] }), grantView);
});

test("older Core and the main assistant cannot expose card or grant controls", async () => {
  const older = fixture([]);
  await older.ready();
  assert.equal(older.model.folderAccessScope(), null);
  assert.equal(older.model.folderGrantScope("colleague"), null);
  const main = fixture([FOLDER_ACCESS_CAPABILITY, FOLDER_GRANTS_CAPABILITY], "main");
  await main.ready();
  assert.equal(main.model.folderAccessScope(), null);
  assert.equal(main.model.folderGrantScope("main"), null);
});

test("allow and change-folder decisions bind generation, run and request; stale A→B→A is rejected", async () => {
  const f = fixture([FOLDER_ACCESS_CAPABILITY]);
  await f.ready();
  const scope = f.model.folderAccessScope();
  f.model.setDraft("yes");
  await f.model.send();
  assert.equal(f.calls.some(row => row.method === "workspace.folder-access.respond"), false);
  assert.equal(await f.model.respondFolderAccess(scope, "change_folder", "/Users/fixture/other"), "review");
  assert.deepEqual(f.calls.find(row => row.method === "workspace.folder-access.respond").params, {
    workspaceId: "A", expectedGeneration: id(5), agentId: "colleague", runId: id(3), requestId: id(1),
    decision: "change_folder", path: "/Users/fixture/other",
  });
  await assert.rejects(f.model.respondFolderAccess(scope, "allow_task", "/Users/fixture/overridden"), /scopeChanged/);
  assert.equal(await f.model.respondFolderAccess(scope, "allow_task"), "granted");
  await f.model.selectAgent("main"); await f.model.selectAgent("colleague");
  await assert.rejects(f.model.respondFolderAccess(scope, "allow_kept"), /scopeChanged/);
  assert.equal(f.calls.filter(row => row.method === "workspace.folder-access.respond").length, 2);
});

test("manual grant and removal send confirmed scoped revision; delayed picker cannot grant after a view switch", async () => {
  const f = fixture([FOLDER_GRANTS_CAPABILITY]);
  await f.ready();
  const scope = f.model.folderGrantScope("colleague");
  assert.deepEqual(await f.model.folderGrants(scope), grantView);
  await f.model.folderGrants(scope, { kind: "register", revision: 2, path: request.path });
  await f.model.folderGrants(scope, { kind: "remove", revision: 2, grantId: entry.id });
  const common = { workspaceId: "A", expectedGeneration: id(5), agentId: "colleague", agentEpoch: 4, expectedRevision: 2, confirmed: true };
  assert.deepEqual(f.calls.find(row => row.method === "workspace.folder-grants.register").params, { ...common, path: request.path });
  assert.deepEqual(f.calls.find(row => row.method === "workspace.folder-grants.remove").params, { ...common, grantId: entry.id });
  await f.model.selectAgent("main"); await f.model.selectAgent("colleague");
  await assert.rejects(f.model.folderGrants(scope, { kind: "register", revision: 2, path: request.path }), /scopeChanged/);
  assert.equal(f.calls.filter(row => row.method === "workspace.folder-grants.register").length, 1);
});

const compiled = await build({
  stdin: { contents: 'export { WorkspaceFolderAccessCard } from "./src/WorkspaceFolderAccessCard.tsx"; export { WorkspaceFolderGrants } from "./src/WorkspaceFolderGrants.tsx";',
    resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "tsx" },
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", external: ["react"], write: false,
});
const target = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(createRequire(import.meta.url), target, target.exports);
const { WorkspaceFolderAccessCard, WorkspaceFolderGrants } = target.exports;

test("all three locales disclose model transmission and residual passwords before any read authorization", async () => {
  const f = fixture([FOLDER_ACCESS_CAPABILITY, FOLDER_GRANTS_CAPABILITY]);
  await f.ready();
  for (const locale of ["en", "zh-Hans", "zh-Hant"]) {
    const t = makeT(locale), disclosure = t("ws.folderGrants.disclosure");
    const card = renderToStaticMarkup(createElement(WorkspaceFolderAccessCard, { model: f.model, scope: f.model.folderAccessScope(),
      t, name: "Lena", locale, disabled: false }));
    assert.ok(card.includes(disclosure));
    assert.ok(card.indexOf(disclosure) < card.indexOf('data-folder-decision="allow_task"'));
    assert.equal((card.match(/aria-describedby/g) || []).length, 2);
    assert.equal((card.match(/hs-btn pri/g) || []).length, 1);
    assert.ok(card.includes(t("ws.folderAccess.source.unverified")));

    const panel = renderToStaticMarkup(createElement(WorkspaceFolderGrants, {
      model: f.model, scope: f.model.folderGrantScope("colleague"), canAdd: true, disabled: false, refreshKey: "fixture", locale,
    }));
    assert.ok(panel.includes(disclosure));
    assert.ok(panel.indexOf(disclosure) < panel.indexOf('aria-describedby='));
  }
});
