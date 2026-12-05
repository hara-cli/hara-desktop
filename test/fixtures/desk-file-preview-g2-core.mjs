import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const [core, desk, root] = process.argv.slice(2);
// Private synthetic fixture only: production ADVERTISED remains []. Import the
// precise previously compiled Core bytes; change only the reviewed-format constant
// in this child module graph, never on disk or in a production environment.
const contractURL=pathToFileURL(core+"/dist/workspace/file-preview-contract.js").href;
const hook=registerHooks({load(url,context,nextLoad){
  const loaded=nextLoad(url,context); if(url!==contractURL)return loaded;
  const source=Buffer.from(loaded.source).toString("utf8");
  const needle="export const ADVERTISED_PREVIEW_FORMATS = Object.freeze([]);";
  assert.equal(source.split(needle).length,2);
  return {...loaded,source:source.replace(needle,'export const ADVERTISED_PREVIEW_FORMATS = Object.freeze(["md","csv"]);')};
}});
const { claimWorkspaceFileLinkNativePipe } = await import(core + "/dist/workspace/file-link-native.js");
const pipe=claimWorkspaceFileLinkNativePipe(3);assert(pipe);
const { startLocalWorkspaceServe } = await import(core + "/dist/serve/local-workspace.js");
const { WorkspaceFilePreviewTransport } = await import(core + "/dist/workspace/file-preview-transport.js");
const { MemoryCredentialVault } = await import(core + "/dist/workspace/credential-vault.js");
hook.deregister();
let counts={};
const original=WorkspaceFilePreviewTransport.prototype.native;
WorkspaceFilePreviewTransport.prototype.native=function(action,...args){
  counts[action]=(counts[action]??0)+1;return original.call(this,action,...args);
};
const { WorkspaceDevConnectionClient } = await import(desk + "/src/workspace-dev-rpc.ts");
const { WorkspaceDevModel } = await import(desk + "/src/workspace-dev-state.ts");

const account = join(dirname(root), "account");
const folder = join(account, "approved"), outside = join(account, "outside.md");
const csv=join(folder,"notes","table.csv");
const leaf = join(folder, "notes", "readme.md"), linked = join(folder, "notes", "linked.md");
for (const location of [root, account, folder, dirname(leaf)]) mkdirSync(location, { mode: 0o700 });
writeFileSync(leaf, "Heading\nprivate fixture body on line two\nFooter\n", { mode: 0o600 });
writeFileSync(csv,"name,value\nfixture,12\n",{mode:0o600});
writeFileSync(outside, "outside fixture body", { mode: 0o600 });
symlinkSync(outside, linked);
const reply = `See \`${leaf}:2\`, \`${linked}:2\` or \`${outside}:2\`.` + " See " + String.fromCharCode(96) + csv + ":1" + String.fromCharCode(96) + ".";
const server = await startLocalWorkspaceServe({ host: "127.0.0.1", port: 0, cwd: root }, {
  root, hostHome: account, discoveryHome: account, legacySourceHome: account, mode: "workspace", version: "fixture",
  credentialVault: new MemoryCredentialVault(), fileLinksNativePipe: pipe,
  providerFactory(saved, binding) { return { id: saved.provider, model: binding.model, async turn() {
    return { text: reply, stop: "end", toolUses: [], usage: { input: 2, output: 2 } };
  } }; },
});

let client, model, selected, source, grantScope, grant;
const lines = createInterface({ input: process.stdin });
const send = value => process.stdout.write(JSON.stringify(value) + "\n");
try {
  send({ ready: true });
  for await (const line of lines) {
    const request = JSON.parse(line);
    if (request.action === "start") {
      client = new WorkspaceDevConnectionClient({ port: server.port, token: server.token, syntheticOnly: false, executionMode: "workspace" }, () => {});
      await client.initialize(server.token, request.bindingId, true, request.formats);
      assert.deepEqual(client.filePreviewFormats(),["md","csv"]);
      model = new WorkspaceDevModel(client, undefined, false, "workspace");
      const init = await client.request("workspace.list", {});
      const created = await client.request("workspace.create", { label: "Fixture", expectedRevision: init.revision });
      const workspace = { workspaceId: created.workspaceId, expectedGeneration: created.resourceGeneration };
      await model.selectWorkspace(workspace.workspaceId);
      await client.request("workspace.agents.createBatch", { ...workspace, runId: crypto.randomUUID(), expectedCatalogRevision: created.agentRevision,
        rows: [{ draftKey: "reader", username: "reader", profile: { displayName: "Reader" }, instructions: "Synthetic",
          runtimeId: "pi", permissionTier: "controlled" }] });
      await model.refresh();
      const agent = model.getSnapshot().workspace.agents.find(row => row.kind === "colleague");
      selected = { ...workspace, agentId: agent.agentId };
      grantScope = { ...selected, agentEpoch: agent.agentEpoch };
      await client.request("workspace.connection.add", { ...workspace, expectedRevision: 0,
        input: { label: "Synthetic", provider: "openai", baseURL: "http://127.0.0.1:1/v1", apiKey: "fixture_key", defaultModel: "fixture_model" } });
      await model.selectAgent(agent.agentId);
      grant = await client.request("workspace.folder-grants.register", { ...grantScope, expectedRevision: 1, confirmed: true, path: folder });
      await client.request("workspace.session.send", { ...selected, requestId: crypto.randomUUID(), message: "Report fixed fixture paths.", source:"ui" });
      for (let attempt = 0; attempt < 140; attempt++) {
        await model.refresh();
        const conversation = model.getSnapshot().workspace.conversation;
        const note = conversation.history.find(row => row.role === "assistant" && row.text === reply);
        if (note?.fileLinkSource && !["running", "draining"].includes(conversation.state)) { source = note.fileLinkSource; break; }
        await delay(25);
      }
      assert.ok(source);
      send(await model.fileLinkReferences(model.fileLinkScope(), source, reply));
    } else if (request.action === "counts") {
      send({counts});
    } else if (request.action === "references") {
      send(await model.fileLinkReferences(model.fileLinkScope(), source, reply));
    } else if (request.action === "revoke") {
      await client.request("workspace.folder-grants.remove", { ...grantScope, expectedRevision: grant.revision, confirmed: true, grantId: grant.grants[0].id });
      send({ revoked: true });
    } else if (request.action === "stop") break;
  }
} finally {
  lines.close();
  client?.close();
  await server.close();
}
