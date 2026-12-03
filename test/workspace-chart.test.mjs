import assert from "node:assert/strict";
import test from "node:test";
import { chartPalette } from "../src/workspace-chart-frame.ts";
import { parseWorkspaceChart, validateChartResult, chartCsv, chartTable, CHART_MAX_BYTES, CHART_VIEW } from "../src/workspace-chart.ts";
import { workspaceDiagramMarkup, workspacePendingDiagram } from "../src/workspace-diagram-markdown.ts";
import { workspaceRichStreamSections } from "../src/workspace-rich-markdown.ts";
import { requestWorkspaceChart, requestWorkspaceDiagram } from "../src/workspace-diagram-client.ts";

const fence = (kind, body) => "~".repeat(3) + kind + "\n" + body + "\n" + "~".repeat(3) + "\n\n";
const categorical = (type, names = ["甲", "乙"], data = [1, 2], name = "系列") => JSON.stringify({
  type, x: names, series: [{ name, data }],
});
const source = categorical("bar");
const mermaid = "graph TD\nFirst-->Last";

test("chart palette consumes shared tokens in order and never serializes invalid CSS", t => {
  const previous = globalThis.getComputedStyle;
  const root = { dataset: {} };
  const swatches = ["#101010", "#202020", "#303030", "#404040", "#505050", "#606060"];
  const values = new Map(swatches.map((color, index) => [`--hara-chart-${index + 1}`, ` ${color} `]));
  values.set("--hara-text-secondary", "#e0e0e0");
  globalThis.getComputedStyle = element => {
    assert.equal(element, root);
    return { getPropertyValue: name => values.get(name) ?? "" };
  };
  t.after(() => { globalThis.getComputedStyle = previous; });

  assert.deepEqual(chartPalette(root).colors, swatches);
  values.set("--hara-chart-2", "#fedcba");
  values.delete("--hara-chart-5");
  values.set("--hara-chart-6", "url(#other)");
  assert.deepEqual(chartPalette(root).colors, ["#101010", "#fedcba", "#303030", "#404040", "#e0e0e0", "#e0e0e0"]);
});

test("five closed schemas reconstruct canonical data and explain the same table", () => {
  for (const type of ["bar", "line", "area", "donut"]) {
    const parsed = parseWorkspaceChart(categorical(type, ["台北", "青森"], [1, 2], "訪問"));
    assert.equal(parsed.chart.type, type);
    assert.deepEqual(validateChartResult(parsed), parsed);
    assert.deepEqual(chartTable(parsed.chart, "類別", "系列"), { headings: ["類別", "訪問"], rows: [["台北", 1], ["青森", 2]] });
  }
  const parsed = parseWorkspaceChart('{"type":"scatter","series":[{"name":"S","data":[[-2,0],[3,2]]}]}');
  assert.deepEqual(validateChartResult(parsed), parsed);
  assert.deepEqual(chartTable(parsed.chart, "Category", "Series").rows, [["S", -2, 0], ["S", 3, 2]]);
});

test("the raw key scan rejects duplicates even when keys use different escaped spellings", () => {
  const repeated = source.replace('"type":"bar"', '"type":"bar","\\u0074ype":"line"');
  const repeatedSeries = source.replace('"name":"系列"', '"name":"original","\\u006eame":"different"');
  for (const text of [repeated, repeatedSeries, source.replace('"type":"bar"', '"type":"bar","type":"bar"')]) {
    assert.deepEqual(parseWorkspaceChart(text), { failure: "invalid" });
  }
  for (const key of ["style", "constructor", "__proto__", "prototype", "url"]) {
    assert.deepEqual(parseWorkspaceChart(source.replace("{", '{"' + key + '":0,')), { failure: "unsupported" });
    assert.deepEqual(parseWorkspaceChart(source.replace('[{"name"', '[{"' + key + '":0,"name"')), { failure: "unsupported" });
  }
  assert.equal(parseWorkspaceChart(categorical("bar", ['{ "type": "bar" }', 'A: B'])).chart.type, "bar");
  assert.deepEqual(parseWorkspaceChart("[".repeat(6000) + "]".repeat(6000)), { failure: "invalid" });
});

test("values, geometry and ticks stay finite at extremes, -0, zero and one point", () => {
  const candidates = [
    '{"type":"bar","x":["L","R"],"series":[{"name":"S","data":[-1.7e308,1.7e308]}]}',
    '{"type":"line","x":["L"],"series":[{"name":"S","data":[-0]}]}',
    '{"type":"area","x":["L","R"],"series":[{"name":"S","data":[0,0]}]}',
    '{"type":"scatter","series":[{"name":"S","data":[[-1.7e308,1.7e308],[1.7e308,-1.7e308],[0,-0]]}]}',
    '{"type":"scatter","series":[{"name":"S","data":[[5e-324,1.7e308]]}]}',
    '{"type":"donut","x":["L","R","tiny"],"series":[{"name":"S","data":[1.7e308,1.7e308,0]}]}',
  ];
  for (const input of candidates) {
    const parsed = parseWorkspaceChart(input);
    assert.ok(parsed.layout, input);
    assert.deepEqual(validateChartResult(parsed), parsed);
    for (const { x, y } of parsed.layout.points) {
      assert.ok(Number.isFinite(x) && x >= 0 && x <= CHART_VIEW.width);
      assert.ok(Number.isFinite(y) && y >= 0 && y <= CHART_VIEW.height);
    }
    for (const tick of [...parsed.layout.xTicks, ...parsed.layout.yTicks]) {
      assert.ok(Number.isFinite(tick.at));
      if (typeof tick.value === "number") assert.ok(Number.isFinite(tick.value));
    }
  }
  assert.equal(Object.is(parseWorkspaceChart(candidates[1]).chart.series[0].data[0], -0), true);
  assert.equal(parseWorkspaceChart(candidates[5]).layout.arcs[2].start, parseWorkspaceChart(candidates[5]).layout.arcs[2].end);
});

test("only canonical shape and aggregate limits are accepted", () => {
  const rows = count => Array.from({ length: count }, (_, i) => String(i));
  assert.equal(parseWorkspaceChart(categorical("bar", rows(200), rows(200).map(Number))).layout.points.length, 200);
  assert.equal(parseWorkspaceChart(categorical("bar", rows(201), rows(201).map(Number))).failure, "limit");
  for (const size of [6, 7]) {
    const value = { type: "bar", x: ["X"], series: rows(size).map(name => ({ name, data: [1] })) };
    assert.equal(parseWorkspaceChart(JSON.stringify(value)).failure, size === 6 ? undefined : "limit");
  }
  const mixed = { type: "bar", x: rows(101), series: ["A", "B"].map(name => ({ name, data: rows(101).map(Number) })) };
  assert.equal(parseWorkspaceChart(JSON.stringify(mixed)).failure, "limit");
  assert.equal(parseWorkspaceChart(source + " ".repeat(CHART_MAX_BYTES - Buffer.byteLength(source))).chart.type, "bar");
  assert.equal(parseWorkspaceChart(source + " ".repeat(CHART_MAX_BYTES - Buffer.byteLength(source) + 1)).failure, "limit");
  for (const wrong of [
    categorical("donut", ["A", "B"], [0, 0]), categorical("donut", ["A", "B"], [-1, 1]),
    categorical("line", ["A", "B"], [1]), categorical("area", ["A", "\u202EB"], [1, 2]),
    categorical("area", ["A", "\nB"], [1, 2]),
    '{"type":"bar","x":["A"],"series":[{"name":"S","data":[1e999]}]}',
    '{"type":"scatter","series":[{"name":"S","data":[[0,1,2]]}]}',
  ]) assert.equal(parseWorkspaceChart(wrong).failure, "invalid", wrong);
  assert.equal(parseWorkspaceChart(categorical("donut", rows(7), rows(7).map(Number))).failure, "limit");
});

test("host rejects malformed geometry and arbitrary markup fields in Worker responses", () => {
  for (const point of [{ x: 0, y: 249 }, { x: Infinity, y: 0 }, { x: NaN, y: 3 }, { x: 0, y: 0, class: "invalid" }]) {
    const result = parseWorkspaceChart(source);
    result.layout.points[0] = point;
    assert.deepEqual(validateChartResult(result), { failure: "invalid" });
  }
  const result = parseWorkspaceChart(source);
  result.chart.title = "<b>inert as text</b>";
  assert.deepEqual(validateChartResult(result), result);
  const holes = parseWorkspaceChart(source);
  delete holes.chart.x[0];
  assert.deepEqual(validateChartResult(holes), { failure: "invalid" });
  const sparseData = parseWorkspaceChart(source);
  delete sparseData.chart.series[0].data[0];
  assert.deepEqual(validateChartResult(sparseData), { failure: "invalid" });
  result.layout.svg = "<svg/>";
  assert.deepEqual(validateChartResult(result), { failure: "invalid" });
});

test("CSV guards every text cell and retains exact finite numeric data", () => {
  const values = [["=heading", 'has "quote", and\nline', "\tleading", "+x", "-x", "@x", "\rleading", "  =x"],
    ["+category", -42, -0, 1.7e308, 5e-324]];
  const rows = chartCsv(values);
  assert.equal(rows, `"'=heading","has ""quote"", and\nline","'\tleading","'+x","'-x","'@x","'\rleading","'  =x"\r\n"'+category",-42,-0,1.7e+308,5e-324\r\n`);
});

test("mixed fences share the eight-slot budget and never cross-bind kinds", () => {
  const mix = Array.from({ length: 9 }, (_, index) => index % 2 ? fence("mermaid", mermaid) : fence("hara-chart", source)).join("");
  const bound = workspaceDiagramMarkup(mix).sources;
  assert.equal(bound.size, 8);
  const kinds = [...bound.values()].map(value => value.kind);
  assert.deepEqual(kinds, Array.from({ length: 8 }, (_, index) => index % 2 ? "diagram" : "chart"));
  assert.equal(workspaceRichStreamSections(mix).filter(section => section.diagrams).length, 8);
  const fake = '<pre><code class="language-hara-chart">as text</code></pre>\n\n';
  assert.equal(workspaceDiagramMarkup(fake + fence("mermaid", mermaid)).sources.values().next().value.kind, "diagram");
  const falseToken = { type: "code", lang: "hara-chart", raw: fence("mermaid", mermaid), text: source };
  const falseOther = { type: "code", lang: "mermaid", raw: fence("hara-chart", source), text: mermaid };
  assert.equal(workspaceDiagramMarkup("", [], [falseToken, falseOther]).sources.size, 0);
  assert.equal(workspacePendingDiagram("Before\n\n~~~hara-chart\n" + source), "Before\n\n");
});

test("chart and Mermaid requests share the Worker and use different response validators", async t => {
  const previous = globalThis.Worker;
  const spawned = [];
  globalThis.Worker = class {
    constructor() { spawned.push(this); }
    postMessage(payload) { this.payload = payload; }
    terminate() { this.terminated = true; }
  };
  t.after(() => { globalThis.Worker = previous; });
  const first = requestWorkspaceChart(source, new AbortController().signal);
  const second = requestWorkspaceDiagram(mermaid, new AbortController().signal);
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].payload, { kind: "chart", source });
  spawned[0].onmessage({ data: parseWorkspaceChart(source) });
  assert.equal((await first).chart.type, "bar");
  assert.equal(spawned.length, 2);
  assert.equal(spawned[1].payload, mermaid);
  spawned[1].onmessage({ data: parseWorkspaceChart(source) });
  assert.deepEqual(await second, { failure: "invalid" });
});

test("canceling the active chart and sibling diagram from one view does not start another Worker", async t => {
  const previous = globalThis.Worker;
  const spawned = [];
  globalThis.Worker = class {
    constructor() { spawned.push(this); }
    postMessage() {}
    terminate() { this.terminated = true; }
  };
  t.after(() => { globalThis.Worker = previous; });
  const active = new AbortController(), queued = new AbortController();
  const chart = requestWorkspaceChart(source, active.signal);
  const diagram = requestWorkspaceDiagram(mermaid, queued.signal);
  active.abort();
  queued.abort();
  assert.deepEqual(await Promise.all([chart, diagram]), [{ failure: "timeout" }, { failure: "timeout" }]);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].terminated, true);
});
