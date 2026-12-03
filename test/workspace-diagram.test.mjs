import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { DIAGRAM_MAX_BYTES, parseWorkspaceDiagram, validateDiagramResult } from "../src/workspace-diagram.ts";
import { workspaceDiagramMarkup, workspacePendingDiagram, DIAGRAM_MARKER } from "../src/workspace-diagram-markdown.ts";
import { DIAGRAM_FRAME_CSS, DIAGRAM_FRAME_POLICY, diagramColor } from "../src/workspace-diagram-frame.ts";
import { parseAppearance, supportsWorkspaceDiagrams } from "../src/violet-appearance.ts";
import { requestWorkspaceDiagram } from "../src/workspace-diagram-client.ts";

const fixture = 'flowchart LR\n  browser["瀏覽器 · Browser"] -->|request| desk[Desk]\n  desk -.-> decision{Ready?}\n  decision ==> core([Core])';
const fenced = source => "`".repeat(3) + "mermaid\n" + source + "\n" + "`".repeat(3) + "\n";

test("flowchart produces the bounded geometry and retains edge and accessible labels", () => {
  const result = parseWorkspaceDiagram(fixture);
  assert.ok(result.diagram);
  assert.deepEqual(validateDiagramResult(result), result);
  assert.deepEqual(result.diagram.nodes.map(({ label, shape }) => [label, shape]), [
    ["瀏覽器 · Browser", "box"], ["Desk", "box"], ["Ready?", "decision"], ["Core", "round"],
  ]);
  assert.deepEqual(result.diagram.edges.map(({ from, to, label, kind }) => [from, to, label, kind]), [
    [0, 1, "request", "arrow"], [1, 2, "", "dotted"], [2, 3, "", "thick"],
  ]);
  for (const direction of ["LR", "RL", "TD", "TB", "BT"]) {
    const { diagram } = parseWorkspaceDiagram(`graph ${direction}\nA-->B`);
    const horizontal = direction === "LR" || direction === "RL";
    const axis = horizontal ? "x" : "y";
    assert.equal(diagram.horizontal, horizontal);
    assert.equal(diagram.nodes[0][axis] < diagram.nodes[1][axis], direction !== "RL" && direction !== "BT");
  }
  const { diagram } = parseWorkspaceDiagram('flowchart TD\nA["a\u202Eb\u000Cc"]');
  assert.equal(diagram.nodes[0].label, "abc");
});

test("unavailable syntax falls back as a whole, with no markup or dynamic graph settings", () => {
  for (const source of [
    "sequenceDiagram\nAlice->>Bob: Hi", "---\nconfig: true\n---\nflowchart LR\nA",
    "flowchart TD\nA-->B\nB-->A", "flowchart TD\nclick A href", "flowchart TD\nA\n%%{init: {}}%%",
    "flowchart TD\nA\nclassDef x fill:red", "flowchart TD\nA\nstyle A fill:red",
    "flowchart TD\nsubgraph First\nA\nend",
  ]) assert.equal(parseWorkspaceDiagram(source).failure, "unsupported");
  for (const source of ["flowchart TD\nA[<b>text</b>]", "flowchart TD\nA-->|x\nB", "flowchart TD"]) {
    assert.equal(parseWorkspaceDiagram(source).failure, "invalid");
  }
});

test("limits enforce UTF-8 bytes, nodes, edges, and length without partial geometry", () => {
  const top = "flowchart LR\n";
  assert.equal(parseWorkspaceDiagram(top + "字".repeat(Math.ceil(DIAGRAM_MAX_BYTES / 3))).failure, "limit");
  const names = count => Array.from({ length: count }, (_, i) => "N" + i).join("\n");
  assert.equal(parseWorkspaceDiagram(top + names(80)).diagram.nodes.length, 80);
  assert.equal(parseWorkspaceDiagram(top + names(81)).failure, "limit");
  assert.equal(parseWorkspaceDiagram(top + "A-->B\n".repeat(160)).diagram.edges.length, 160);
  assert.equal(parseWorkspaceDiagram(top + "A-->B\n".repeat(161)).failure, "limit");
  assert.equal(parseWorkspaceDiagram(top + "A".repeat(769)).failure, "limit");
});

test("host discards malformed Worker geometry and unknown outcomes", () => {
  const valid = parseWorkspaceDiagram("graph TD\nA-->B");
  for (const patch of [
    { width: Number.POSITIVE_INFINITY }, { height: 99999 },
    { nodes: [{ x: 0, y: 0, shape: "foreignObject", label: "Bad" }] },
    { nodes: [{ x: 0, y: 0, shape: "box", label: "<script>" }] },
    { edges: [{ from: 0, to: 2, kind: "arrow", label: "Bad" }] },
  ]) assert.deepEqual(validateDiagramResult({ diagram: { ...valid.diagram, ...patch } }), { failure: "invalid" });
  assert.deepEqual(validateDiagramResult({ failure: "raw error" }), { failure: "invalid" });
});

test("only complete top-level Mermaid tokens get fresh source-bound markers", () => {
  const first = workspaceDiagramMarkup(fenced(fixture));
  const [oldMarker] = first.sources.keys();
  assert.deepEqual([...first.sources.values()], [{ kind: "diagram", source: fixture }]);
  const raw = `<pre><code class="language-mermaid">flowchart TD\nA</code></pre>\n\n<div ${DIAGRAM_MARKER}="${oldMarker}"></div>\n\n`;
  const genuine = "graph TD\nVerified";
  const next = workspaceDiagramMarkup(raw + fenced(genuine));
  const [newMarker] = next.sources.keys();
  assert.notEqual(oldMarker, newMarker);
  assert.match(next.html, new RegExp(newMarker));
  assert.equal(next.sources.get(oldMarker), undefined);
  assert.equal(next.sources.get(newMarker)?.source, genuine);
  const quoted = fenced(genuine).trimEnd().split("\n").map(line => "> " + line).join("\n");
  assert.equal(workspaceDiagramMarkup(quoted).sources.size, 0);
  assert.equal(workspaceDiagramMarkup(fenced(genuine).slice(0, -5)).sources.size, 0);
  assert.equal(workspaceDiagramMarkup(fenced(genuine), ["Verified"]).sources.size, 0);
  assert.equal(workspaceDiagramMarkup((fenced(genuine) + "\n").repeat(9)).sources.size, 8);
  assert.equal(workspacePendingDiagram("Before\n\n" + fenced(genuine).slice(0, -5)), "Before\n\n");
  assert.equal(workspacePendingDiagram(fenced(genuine)), null);
  assert.equal(workspacePendingDiagram((fenced(genuine) + "\n").repeat(8) + fenced(genuine).slice(0, -5)), null);
});

test("CSP authorizes a fixed stylesheet only; color values cannot contain CSS or URL syntax", () => {
  const hash = createHash("sha256").update(DIAGRAM_FRAME_CSS).digest("base64");
  assert.match(DIAGRAM_FRAME_POLICY, /^default-src 'none'/);
  assert.ok(DIAGRAM_FRAME_POLICY.includes(`style-src 'sha256-${hash}'`));
  assert.ok(DIAGRAM_FRAME_POLICY.includes("script-src 'none'") && DIAGRAM_FRAME_POLICY.includes("connect-src 'none'"));
  for (const color of ["var(--outside)", "url(https://example.test)", "rgb(500,0,0)", "red; color:blue", "rgba(1,2,3,2)"]) {
    assert.equal(diagramColor(color, "#FFF"), "#FFF");
  }
  assert.equal(diagramColor(" rgba(1, 2, 3, 0.4) ", "#FFF"), "rgba(1, 2, 3, 0.4)");
  assert.equal(diagramColor("#141318", "#FFF"), "#141318");
});

test("local diagram setting defaults on for macOS; Windows and iPad stay at source", () => {
  assert.notEqual(parseAppearance({}).drawDiagrams, false);
  assert.equal(parseAppearance({ drawDiagrams: false }).drawDiagrams, false);
  assert.notEqual(parseAppearance({ drawDiagrams: "false" }).drawDiagrams, false);
  assert.equal(supportsWorkspaceDiagrams("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), true);
  assert.equal(supportsWorkspaceDiagrams("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), false);
  assert.equal(supportsWorkspaceDiagrams("Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)"), false);
});

test("deadline and cancellation terminate Worker jobs and late responses cannot overwrite timeout", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const previous = globalThis.Worker;
  const spawned = [];
  globalThis.Worker = class {
    constructor() { spawned.push(this); }
    postMessage(source) { this.sent = source; }
    terminate() { this.terminated = true; }
  };
  t.after(() => { globalThis.Worker = previous; });
  const aborted = new AbortController();
  const first = requestWorkspaceDiagram(fixture, new AbortController().signal);
  const second = requestWorkspaceDiagram(fixture, aborted.signal);
  assert.equal(spawned.length, 1);
  aborted.abort();
  assert.deepEqual(await second, { failure: "timeout" });
  t.mock.timers.tick(2000);
  assert.equal(spawned[0].terminated, true);
  spawned[0].onmessage({ data: parseWorkspaceDiagram(fixture) });
  assert.deepEqual(await first, { failure: "timeout" });
  assert.equal(spawned.length, 1);
  assert.deepEqual(await requestWorkspaceDiagram("X".repeat(DIAGRAM_MAX_BYTES + 1), new AbortController().signal), { failure: "limit" });
  assert.equal(spawned.length, 1);
});


test("the next diagram gets two full seconds from dispatch even after spending time in the queue", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const previous = globalThis.Worker;
  const spawned = [];
  globalThis.Worker = class {
    constructor() { spawned.push(this); }
    postMessage(source) { this.source = source; }
    terminate() { this.terminated = true; }
  };
  t.after(() => { globalThis.Worker = previous; });

  const first = requestWorkspaceDiagram("graph TD\nFirst", new AbortController().signal);
  const second = requestWorkspaceDiagram(fixture, new AbortController().signal);
  const third = requestWorkspaceDiagram("graph TD\nThird", new AbortController().signal);
  t.mock.timers.tick(1800);
  assert.equal(spawned.length, 1);
  spawned[0].onmessage({ data: parseWorkspaceDiagram(spawned[0].source) });
  assert.ok((await first).diagram);

  t.mock.timers.tick(1800);
  assert.equal(spawned.length, 2);
  assert.equal(spawned[1].terminated, undefined);
  spawned[1].onmessage({ data: parseWorkspaceDiagram(spawned[1].source) });
  assert.deepEqual(await second, parseWorkspaceDiagram(fixture));

  t.mock.timers.tick(1999);
  assert.equal(spawned[2].terminated, undefined);
  t.mock.timers.tick(1);
  assert.equal(spawned[2].terminated, true);
  assert.deepEqual(await third, { failure: "timeout" });
});
