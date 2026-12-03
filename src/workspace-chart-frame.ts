import { arcAnchor, chartData, CHART_RING, CHART_VIEW, FULL_TURN, type Chart, type ChartLayout } from "./workspace-chart.ts";
import { diagramColor, workspaceDrawingDocument } from "./workspace-diagram-frame.ts";

const NAMESPACE = "http://www.w3.org/2000/svg";
// UIUX P3b preview palette until the corresponding 2.4.0 chart tokens are synced.
const DARK = ["#93C5FD", "#F0B37E", "#7FD1AE", "#E78FB3", "#C9B6F2", "#E5D17A"];
const LIGHT = ["#1D4ED8", "#C2570C", "#0F7B5F", "#B83280", "#6B4FBB", "#8A6D00"];

export function chartPalette(root: HTMLElement) {
  const light = root.dataset.theme === "light" || root.dataset.visualTheme === "daylight";
  const styles = getComputedStyle(root);
  const token = (name: string, fallback: string) => diagramColor(styles.getPropertyValue("--hara-" + name), fallback);
  return {
    colors: (light ? LIGHT : DARK).map((fallback, i) => token("chart-" + (i + 1), fallback)),
    surface: token("bg-surface", light ? "#FFF" : "#24232B"),
    ink: token("text-secondary", light ? "#5B5675" : "#B4B0BF"),
    grid: token("border-subtle", light ? "#DDD6EE" : "#3D3946"),
  };
}

export const chartViewBox = `0 0 ${CHART_VIEW.width} ${CHART_VIEW.height}`;

export function chartArcPath(start: number, end: number) {
  if (start === end) return "";
  const from = arcAnchor(start);
  const middle = arcAnchor((start + end) / 2);
  const to = arcAnchor(end);
  const radius = CHART_RING.radius;
  // Split so a full circle remains a pair of finite arcs.
  return `M ${from.x} ${from.y} A ${radius} ${radius} 0 0 1 ${middle.x} ${middle.y} A ${radius} ${radius} 0 0 1 ${to.x} ${to.y}`;
}

export function chartBar(layout: ChartLayout, index: number) {
  const point = layout.points[index];
  return { x: point.x - layout.barWidth / 2, y: Math.min(point.y, layout.baseline),
    width: layout.barWidth, height: Math.max(1, Math.abs(point.y - layout.baseline)) };
}

function shortened(label: string): string {
  const points = Array.from(label);
  return points.length > 10 ? points.slice(0, 9).join("") + "…" : label;
}

export function chartNumber(value: number, locale: string, precise = false): string {
  const absolute = Math.abs(value);
  const scientific = absolute >= 1e12 || (absolute > 0 && absolute < 0.001);
  return value.toLocaleString(locale, scientific ? { notation: "scientific", maximumSignificantDigits: precise ? 17 : 5 }
    : { maximumSignificantDigits: precise ? 17 : 12 });
}

export function workspaceChartDocument(chart: Chart, layout: ChartLayout, locale: string, palette: ReturnType<typeof chartPalette>) {
  function element<T extends "svg" | "g" | "rect" | "line" | "circle" | "path" | "polyline" | "polygon" | "text">(
    tag: T, attributes: Record<string, string | number>, text?: string,
  ): SVGElementTagNameMap[T] {
    const item = document.createElementNS(NAMESPACE, tag);
    for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, String(value));
    if (text !== undefined) item.textContent = text;
    return item;
  }
  const svg = element("svg", { viewBox: chartViewBox, "font-family": "system-ui, sans-serif" });
  svg.append(element("rect", { width: CHART_VIEW.width, height: CHART_VIEW.height, fill: palette.surface }));
  const data = chartData(chart);
  if (chart.type === "donut") {
    layout.arcs.forEach(({ start, end }, index) => {
      if (start !== end) svg.append(element("path", { d: chartArcPath(start, end), fill: "none",
        stroke: palette.colors[index], "stroke-width": CHART_RING.stroke }));
    });
    return workspaceDrawingDocument(svg);
  }
  for (const tick of layout.yTicks) {
    svg.append(element("line", { x1: CHART_VIEW.left, x2: CHART_VIEW.right, y1: tick.at, y2: tick.at, stroke: palette.grid }));
    svg.append(element("text", { x: CHART_VIEW.left - 6, y: tick.at + 4, "text-anchor": "end",
      fill: palette.ink, "font-size": 11 }, chartNumber(tick.value as number, locale)));
  }
  for (const tick of layout.xTicks) {
    const label = typeof tick.value === "number" ? chartNumber(tick.value, locale) : shortened(tick.value);
    svg.append(element("text", { x: Math.min(CHART_VIEW.right - 10, tick.at), y: CHART_VIEW.height - 10,
      "text-anchor": "middle", fill: palette.ink, "font-size": 11 }, label));
  }
  if (chart.type === "line" || chart.type === "area") {
    chart.series.forEach((_, series) => {
      const points = layout.points.filter((_, index) => data[index].series === series);
      const line = points.map(point => `${point.x},${point.y}`).join(" ");
      const color = palette.colors[series];
      if (chart.type === "area") {
        const base = layout.baseline;
        svg.append(element("polygon", { points: `${points[0].x},${base} ${line} ${points[points.length - 1].x},${base}`,
          fill: color, "fill-opacity": .18 }));
      }
      svg.append(element("polyline", { points: line, fill: "none", stroke: color, "stroke-width": 2 }));
    });
  }
  layout.points.forEach((point, index) => {
    const fill = palette.colors[data[index].series];
    svg.append(chart.type === "bar" ? element("rect", { ...chartBar(layout, index), fill })
      : element("circle", { cx: point.x, cy: point.y, r: 3.3, fill }));
  });
  return workspaceDrawingDocument(svg);
}

export function chartArcHit(layout: ChartLayout, x: number, y: number): number {
  const dx = x - CHART_RING.x, dy = y - CHART_RING.y;
  if (Math.abs(Math.hypot(dx, dy) - CHART_RING.radius) > CHART_RING.stroke / 2) return -1;
  const angle = (Math.atan2(dx, -dy) + FULL_TURN) % FULL_TURN;
  return layout.arcs.findIndex(arc => angle >= arc.start && angle < arc.end);
}
