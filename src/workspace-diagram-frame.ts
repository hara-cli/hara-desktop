import { NODE_HEIGHT, NODE_WIDTH, type WorkspaceDiagram } from "./workspace-diagram.ts";

const namespace = "http://www.w3.org/2000/svg";
export const DIAGRAM_FRAME_CSS = "html,body{margin:0}svg{display:block;width:100vw;height:100vh}";
const styleHash = "cbpSvwzZrT04jj6daR9Y434wWfD4qywBejdZ2mmRaKY=";
export const DIAGRAM_FRAME_POLICY = [
  "default-src 'none'", "script-src 'none'", "connect-src 'none'", "img-src 'none'", "font-src 'none'",
  "media-src 'none'", "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
  `style-src 'sha256-${styleHash}'`,
].join("; ");

export function diagramColor(value: string, fallback: string): string {
  const color = value.trim();
  if (/^#(?:[a-f0-9]{3}|[a-f0-9]{4}|[a-f0-9]{6}|[a-f0-9]{8})$/iu.test(color)) return color;
  const rgb = /^rgb(a?)\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0(?:\.\d{1,4})?|1(?:\.0{1,4})?))?\s*\)$/iu.exec(color);
  if (!rgb || Boolean(rgb[1]) !== Boolean(rgb[5]) || rgb.slice(2, 5).some(channel => Number(channel) > 255)) return fallback;
  return color;
}

export function workspaceDiagramDocument(graph: WorkspaceDiagram): string {
  const documentRoot = document.documentElement;
  const styles = getComputedStyle(documentRoot);
  const light = documentRoot.dataset.theme === "light" || documentRoot.dataset.visualTheme === "daylight";
  const token = (name: string, fallback: string) => diagramColor(styles.getPropertyValue("--hara-" + name), fallback);
  const surface = token("bg-surface", light ? "#FFFFFF" : "#24232B");
  const background = token("bg-content", light ? "#FAFAFF" : "#1D1C23");
  const border = token("border-control", light ? "#8E849F" : "#888491");
  const ink = token("text-primary", light ? "#1A1530" : "#DFDCE5");
  const secondary = token("text-secondary", light ? "#5B5675" : "#B4B0BF");
  const line = token("text-tertiary", light ? "#726587" : "#9F9BA8");

  function element(tag: "svg" | "rect" | "polygon" | "polyline" | "text" | "g", attributes: Record<string, string | number>, label?: string) {
    const node = document.createElementNS(namespace, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    if (label !== undefined) node.textContent = label;
    return node;
  }

  const canvas = element("svg", {});
  canvas.append(element("rect", { width: "100%", height: "100%", fill: surface }));
  const svg = element("svg", { width: "100%", height: "100%", viewBox: `0 0 ${graph.width} ${graph.height}`, "font-family": "system-ui, sans-serif" });
  const words = (label: string, x: number, y: number, fill: string, size: number, limit: number, maxLines: number) => {
    const chars = Array.from(label);
    const lines: string[] = [];
    let index = 0;
    while (index < chars.length && lines.length < maxLines) {
      let width = 0;
      let end = index;
      while (end < chars.length && width < limit) {
        width += /^[\x20-\x7E]$/u.test(chars[end]) ? 1 : 2;
        end++;
      }
      const shortened = lines.length + 1 === maxLines && end < chars.length;
      lines.push(chars.slice(index, shortened ? end - 1 : end).join("") + (shortened ? "…" : ""));
      index = end;
    }
    const step = size + 2;
    return lines.map((text, offset) => element("text", {
      x, y: y + (offset - (lines.length - 1) / 2) * step,
      "text-anchor": "middle", "dominant-baseline": "central", fill, "font-size": size,
    }, text));
  };

  for (const edge of graph.edges) {
    const from = graph.nodes[edge.from], to = graph.nodes[edge.to];
    const reverse = graph.horizontal ? from.x > to.x : from.y > to.y;
    const [x1, y1, x2, y2] = graph.horizontal
      ? [from.x + (reverse ? 0 : NODE_WIDTH), from.y + NODE_HEIGHT / 2, to.x + (reverse ? NODE_WIDTH : 0), to.y + NODE_HEIGHT / 2]
      : [from.x + NODE_WIDTH / 2, from.y + (reverse ? 0 : NODE_HEIGHT), to.x + NODE_WIDTH / 2, to.y + (reverse ? NODE_HEIGHT : 0)];
    const middleX = (x1 + x2) / 2, middleY = (y1 + y2) / 2;
    const lead = graph.horizontal ? `${middleX},${y1} ${middleX},${y2}` : `${x1},${middleY} ${x2},${middleY}`;
    svg.append(element("polyline", {
      points: `${x1},${y1} ${lead} ${x2},${y2}`, fill: "none", stroke: line,
      "stroke-width": edge.kind === "thick" ? 2.25 : 1.25, ...(edge.kind === "dotted" ? { "stroke-dasharray": "4 3" } : {}),
    }));
    const tip = reverse ? 7 : -7;
    if (edge.kind !== "line") {
      const base = graph.horizontal ? `${x2 + tip},${y2 - 4} ${x2 + tip},${y2 + 4}` : `${x2 - 4},${y2 + tip} ${x2 + 4},${y2 + tip}`;
      svg.append(element("polygon", { points: `${x2},${y2} ${base}`, fill: line }));
    }
    if (edge.label) svg.append(...words(edge.label, middleX, middleY - 12, secondary, 11, 36, 2));
  }
  for (const node of graph.nodes) {
    const { x, y } = node;
    const cx = x + NODE_WIDTH / 2, cy = y + NODE_HEIGHT / 2;
    const fill = { fill: background, stroke: border, "stroke-width": 1.25 };
    svg.append(node.shape === "decision"
      ? element("polygon", { points: `${cx},${y} ${x + NODE_WIDTH},${cy} ${cx},${y + NODE_HEIGHT} ${x},${cy}`, ...fill })
      : element("rect", { x, y, width: NODE_WIDTH, height: NODE_HEIGHT, rx: node.shape === "round" ? 16 : 8, ...fill }));
    svg.append(...words(node.label, cx, cy, ink, 12.5, node.shape === "decision" ? 21 : 27, node.shape === "decision" ? 2 : 3));
  }
  canvas.append(svg);
  return workspaceDrawingDocument(canvas);
}

export function workspaceDrawingDocument(canvas: SVGElement): string {
  const mark = new XMLSerializer().serializeToString(canvas);
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${DIAGRAM_FRAME_POLICY}"><style>${DIAGRAM_FRAME_CSS}</style></head><body>${mark}</body></html>`;
}
