export const CHART_MAX_BYTES = 16 * 1024;
const MAX_POINTS = 200;
const MAX_SERIES = 6;
const MAX_TICKS = 6;
const TOP_KEYS = ["type", "title", "x", "series"] as const;
const SERIES_KEYS = ["name", "data"] as const;

type CategoryType = "bar" | "line" | "area" | "donut";
type Series<T> = { name: string; data: T[] };
export type Chart = { title?: string } & (
  { type: CategoryType; x: string[]; series: Series<number>[] } |
  { type: "scatter"; series: Series<[number, number]>[] }
);
export type ChartDatum = { series: number; x: string | number; y: number };
type Point = { x: number; y: number };
type Tick = { at: number; value: string | number };
type Arc = { start: number; end: number };
export type ChartLayout = {
  points: Point[];
  xTicks: Tick[];
  yTicks: Tick[];
  baseline: number;
  barWidth: number;
  arcs: Arc[];
};
type Failure = "limit" | "unsupported" | "invalid" | "timeout";
export type ChartResult = { chart: Chart; layout: ChartLayout } | { failure: Failure };

export const CHART_VIEW = { width: 600, height: 248, left: 72, right: 578, top: 15, bottom: 218 } as const;
export const CHART_RING = { x: 300, y: 124, radius: 75, stroke: 26 } as const;
export const FULL_TURN = 2 * Math.PI;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function knownKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}

function label(value: unknown, max: number): value is string {
  return typeof value === "string" && !!value.trim() && Array.from(value).length <= max
    && !/[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Scan keys in the original JSON before JSON.parse can discard duplicates. */
function scanKeys(source: string): "invalid" | "unsupported" | undefined {
  const tokens = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|[{}\[\]]/g;
  const scopes: Array<Set<string> | null> = [];
  for (const match of source.matchAll(tokens)) {
    const text = match[0];
    if (text === "{" || text === "[") {
      scopes.push(text === "{" ? new Set() : null);
      if (scopes.length > 5) return "invalid";
    } else if (text === "}" || text === "]") {
      if (!scopes.length || (scopes.pop() !== null) !== (text === "}")) return "invalid";
    } else {
      let after = match.index! + text.length;
      while (/[ \n\r\t]/.test(source[after] ?? "")) after++;
      if (source[after] !== ":") continue;
      const keys = scopes[scopes.length - 1];
      if (!keys) return "invalid";
      const key = JSON.parse(text) as string;
      const allowed: readonly string[] = scopes.length === 1 ? TOP_KEYS : scopes.length === 3 ? SERIES_KEYS : [];
      if (!allowed.includes(key)) return "unsupported";
      if (keys.has(key)) return "invalid";
      keys.add(key);
    }
  }
  return scopes.length ? "invalid" : undefined;
}

function readChart(value: unknown): Chart | Failure {
  if (!object(value) || !knownKeys(value, TOP_KEYS)) return "invalid";
  const { type, title, x, series } = value;
  if (type !== "bar" && type !== "line" && type !== "area" && type !== "scatter" && type !== "donut") {
    return typeof type === "string" ? "unsupported" : "invalid";
  }
  if ("title" in value && !label(title, 120)) return "invalid";
  const heading = typeof title === "string" ? { title } : {};
  if (!Array.isArray(series) || !series.length) return "invalid";
  if (series.length > MAX_SERIES) return "limit";
  let count = 0;
  const rows: Array<{ name: string; data: unknown[] }> = [];
  for (const row of series as unknown[]) {
    if (!object(row) || !knownKeys(row, SERIES_KEYS) || !label(row.name, 64)
      || !Array.isArray(row.data) || !row.data.length) return "invalid";
    count += row.data.length;
    if (count > MAX_POINTS) return "limit";
    rows.push({ name: row.name, data: row.data });
  }
  if (type === "scatter") {
    if ("x" in value) return "unsupported";
    const data: Series<[number, number]>[] = [];
    for (const row of rows) {
      const points: [number, number][] = [];
      for (const pair of row.data) {
        if (!Array.isArray(pair) || pair.length !== 2 || !finite(pair[0]) || !finite(pair[1])) return "invalid";
        points.push([pair[0], pair[1]]);
      }
      data.push({ name: row.name, data: points });
    }
    return { ...heading, type, series: data };
  }
  if (!Array.isArray(x) || !x.length) return "invalid";
  if (x.length > MAX_POINTS || (type === "donut" && x.length > MAX_SERIES)) return "limit";
  const labels = Array.from(x);
  if (!labels.every(value => label(value, 64))) return "invalid";
  if (type === "donut" && rows.length !== 1) return "unsupported";
  const data: Series<number>[] = [];
  for (const row of rows) {
    const values = Array.from(row.data);
    if (values.length !== labels.length || !values.every(finite)) return "invalid";
    if (type === "donut" && (values.some(n => n < 0) || !values.some(n => n > 0))) return "invalid";
    data.push({ name: row.name, data: values });
  }
  return { ...heading, type, x: labels, series: data };
}

/** Categorical points are row-major, exactly like the data table. */
export function chartData(chart: Chart): ChartDatum[] {
  if (chart.type === "scatter") {
    return chart.series.flatMap((row, series) => row.data.map(([x, y]) => ({ series, x, y })));
  }
  return chart.x.flatMap((x, row) => chart.series.map(({ data }, series) => ({ series, x, y: data[row] })));
}

function numericAxis(values: number[], start: number, end: number) {
  const magnitude = Math.max(...values.map(Math.abs)) || 1;
  const scaled = values.map(value => value / magnitude);
  let min = Math.min(...scaled);
  let max = Math.max(...scaled);
  if (min === max) {
    min = -1;
    max = 1;
  }
  const place = (ratio: number) => start + (end - start) * ratio;
  return {
    place(value: number) {
      const ratio = (value / magnitude - min) / (max - min);
      return place(Math.max(0, Math.min(1, ratio)));
    },
    ticks: Array.from({ length: 5 }, (_, index) => {
      const ratio = index / 4;
      const normalized = min * (1 - ratio) + max * ratio;
      return { at: place(ratio), value: normalized * magnitude };
    }),
  };
}

function categoricalTicks(labels: string[], left: number, step: number): Tick[] {
  const count = Math.min(labels.length, MAX_TICKS);
  return Array.from({ length: count }, (_, index) => {
    const row = count === 1 ? 0 : Math.round(index * (labels.length - 1) / (count - 1));
    return { at: left + (row + .5) * step, value: labels[row] };
  });
}

export function arcAnchor(angle: number): Point {
  return { x: CHART_RING.x + CHART_RING.radius * Math.sin(angle), y: CHART_RING.y - CHART_RING.radius * Math.cos(angle) };
}

function layoutChart(chart: Chart): ChartLayout {
  const data = chartData(chart);
  if (chart.type === "donut") {
    const max = Math.max(...data.map(point => point.y));
    const weights = data.map(point => point.y / max);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let used = 0;
    const arcs = weights.map(weight => {
      const start = used / total * FULL_TURN;
      used += weight;
      return { start, end: Math.min(FULL_TURN, used / total * FULL_TURN) };
    });
    return { points: arcs.map(arc => arcAnchor((arc.start + arc.end) / 2)), arcs,
      xTicks: [], yTicks: [], baseline: 0, barWidth: 0 };
  }
  const { left, right, top, bottom } = CHART_VIEW;
  const ys = data.map(point => point.y);
  if (chart.type === "bar" || chart.type === "area") ys.push(0);
  const vertical = numericAxis(ys, bottom, top);
  const baseline = vertical.place(0);
  if (chart.type === "scatter") {
    const horizontal = numericAxis(data.map(point => point.x as number), left, right);
    return { points: data.map(point => ({ x: horizontal.place(point.x as number), y: vertical.place(point.y) })),
      xTicks: horizontal.ticks, yTicks: vertical.ticks, baseline, barWidth: 0, arcs: [] };
  }
  const step = (right - left) / chart.x.length;
  const barWidth = chart.type === "bar" ? Math.min(28, step * .78 / chart.series.length) : 0;
  return {
    points: data.map((point, index) => ({
      x: left + (Math.floor(index / chart.series.length) + .5) * step
        + (point.series - (chart.series.length - 1) / 2) * barWidth,
      y: vertical.place(point.y),
    })),
    xTicks: categoricalTicks(chart.x, left, step), yTicks: vertical.ticks, baseline, barWidth, arcs: [],
  };
}

export function parseWorkspaceChart(source: string): ChartResult {
  if (source.length > CHART_MAX_BYTES || new TextEncoder().encode(source).byteLength > CHART_MAX_BYTES) return { failure: "limit" };
  const error = scanKeys(source);
  if (error) return { failure: error };
  try {
    const chart = readChart(JSON.parse(source));
    return typeof chart === "string" ? { failure: chart } : { chart, layout: layoutChart(chart) };
  } catch {
    return { failure: "invalid" };
  }
}

function inRange(value: unknown, max: number): value is number {
  return finite(value) && value >= 0 && value <= max;
}

function readTicks(value: unknown, bound: number, categorical: boolean): Tick[] | null {
  if (!Array.isArray(value) || value.length > MAX_TICKS) return null;
  const ticks: Tick[] = [];
  for (const tick of value as unknown[]) {
    if (!object(tick) || !knownKeys(tick, ["at", "value"]) || !inRange(tick.at, bound)) return null;
    const text = tick.value;
    if (categorical ? !label(text, 64) : !finite(text)) return null;
    ticks.push({ at: tick.at, value: text as string | number });
  }
  return ticks;
}

/** Only a closed, bounded data projection may cross from the Worker to the DOM. */
export function validateChartResult(value: unknown): ChartResult {
  if (!object(value)) return { failure: "invalid" };
  if (knownKeys(value, ["failure"]) && (value.failure === "limit" || value.failure === "unsupported"
    || value.failure === "invalid" || value.failure === "timeout")) return { failure: value.failure };
  if (!knownKeys(value, ["chart", "layout"])) return { failure: "invalid" };
  const chart = readChart(value.chart);
  const layout = value.layout;
  if (typeof chart === "string" || !object(layout)
    || !knownKeys(layout, ["points", "xTicks", "yTicks", "baseline", "barWidth", "arcs"])) return { failure: "invalid" };
  const { points, arcs, baseline, barWidth } = layout;
  const count = chartData(chart).length;
  if (!Array.isArray(points) || points.length !== count || !Array.isArray(arcs)
    || arcs.length !== (chart.type === "donut" ? count : 0)
    || !inRange(baseline, CHART_VIEW.height) || !inRange(barWidth, 28)) return { failure: "invalid" };
  const xTicks = readTicks(layout.xTicks, CHART_VIEW.width, chart.type !== "scatter");
  const yTicks = readTicks(layout.yTicks, CHART_VIEW.height, false);
  if (!xTicks || !yTicks || (chart.type === "donut" ? xTicks.length || yTicks.length : !xTicks.length || !yTicks.length)) return { failure: "invalid" };
  const checkedPoints: Point[] = [];
  const checkedArcs: Arc[] = [];
  for (const point of points as unknown[]) {
    if (!object(point) || !knownKeys(point, ["x", "y"]) || !inRange(point.x, CHART_VIEW.width)
      || !inRange(point.y, CHART_VIEW.height)) return { failure: "invalid" };
    checkedPoints.push({ x: point.x, y: point.y });
  }
  let edge = 0;
  for (const arc of arcs as unknown[]) {
    if (!object(arc) || !knownKeys(arc, ["start", "end"]) || arc.start !== edge
      || !inRange(arc.end, FULL_TURN) || arc.end < edge) return { failure: "invalid" };
    checkedArcs.push({ start: edge, end: arc.end });
    edge = arc.end;
  }
  if (chart.type === "donut" && edge !== FULL_TURN) return { failure: "invalid" };
  return { chart, layout: { points: checkedPoints, xTicks, yTicks, baseline, barWidth, arcs: checkedArcs } };
}

export function chartTable(chart: Chart, category: string, series: string) {
  if (chart.type === "scatter") {
    return { headings: [series, "X", "Y"], rows: chartData(chart).map(point => [chart.series[point.series].name, point.x, point.y]) };
  }
  return { headings: [category, ...chart.series.map(row => row.name)],
    rows: chart.x.map((label, index) => [label, ...chart.series.map(row => row.data[index])]) };
}

export function chartCsv(rows: readonly (readonly (string | number)[])[]): string {
  return rows.map(row => row.map(cell => {
    if (typeof cell === "number") return Object.is(cell, -0) ? "-0" : String(cell);
    const safe = /^\s*[\t\r\n=+\-@]/u.test(cell) ? "'" + cell : cell;
    return '"' + safe.replace(/"/g, '""') + '"';
  }).join(",")).join("\r\n") + "\r\n";
}
