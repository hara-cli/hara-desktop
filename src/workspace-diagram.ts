export const DIAGRAM_MAX_BYTES = 16 * 1024;
export const DIAGRAM_MAX_NODES = 80;
export const DIAGRAM_MAX_EDGES = 160;
export const DIAGRAMS_PER_REPLY = 8;
export const DIAGRAM_MAX_DIMENSION = 24_000;
export const NODE_WIDTH = 184;
export const NODE_HEIGHT = 72;

export type DiagramFailure = "limit" | "unsupported" | "invalid" | "timeout";
type Shape = "box" | "round" | "decision";
type DiagramNode = { label: string; shape: Shape; x: number; y: number };
type DiagramEdge = { from: number; to: number; label: string; kind: "arrow" | "line" | "dotted" | "thick" };
export type WorkspaceDiagram = {
  nodes: DiagramNode[]; edges: DiagramEdge[]; width: number; height: number; horizontal: boolean;
};
export type DiagramResult = { diagram: WorkspaceDiagram } | { failure: DiagramFailure };

const identifier = /^[a-z0-9_](?:[a-z0-9_]|-(?=[a-z0-9_])){0,63}/i;
const connectors = { "-->": "arrow", "---": "line", "-.->": "dotted", "==>": "thick" } as const;
const brackets = { "[": ["]", "box"], "(": [")", "round"], "{": ["}", "decision"] } as const;
const supportedShapes = new Set(["box", "round", "decision"]);
const supportedEdges = new Set(Object.values(connectors));

function labelText(value: string): string | null {
  const label = value.trim().replace(/^"([^"]*)"$/u, "$1").replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "").trim();
  return !label || label.length > 96 || /[<>"`]/u.test(label) ? null : label;
}

function readNode(input: string) {
  const id = identifier.exec(input)?.[0];
  if (!id || id === "end") return null;
  let rest = input.slice(id.length).trimStart();
  const bracket = brackets[rest[0] as keyof typeof brackets];
  if (!bracket) return { id, label: null, shape: "box" as const, rest };
  const [close, shape] = bracket;
  const doubled = (rest[0] === "(" && rest[1] === "[") || (rest[0] === "[" && rest[1] === "(");
  const start = doubled ? 2 : 1;
  const endSymbol = doubled ? (rest[0] === "(" ? "])" : ")]") : close;
  const quote = rest[start] === '"' ? rest.indexOf('"', start + 1) : -1;
  const end = rest.indexOf(endSymbol, quote >= 0 ? quote + 1 : start);
  if (end < 0) return null;
  const label = labelText(rest.slice(start, end));
  if (!label) return null;
  rest = rest.slice(end + endSymbol.length).trimStart();
  return { id, label, shape, rest };
}

export function parseWorkspaceDiagram(source: string): DiagramResult {
  if (source.length > DIAGRAM_MAX_BYTES || new TextEncoder().encode(source).byteLength > DIAGRAM_MAX_BYTES) return { failure: "limit" };
  const lines = source.replace(/\r\n?/g, "\n").split("\n").filter(line => line.trim());
  const header = /^(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)\s*;?$/u.exec(lines.shift()?.trim() ?? "");
  if (!header) return { failure: "unsupported" };
  const horizontal = header[1] === "LR" || header[1] === "RL";
  const reversed = header[1] === "RL" || header[1] === "BT";
  const nodes: Array<{ label: string; shape: Shape }> = [];
  const ids = new Map<string, number>();
  const edges: DiagramEdge[] = [];
  function addNode(node: NonNullable<ReturnType<typeof readNode>>) {
    let index = ids.get(node.id);
    if (index === undefined) {
      index = nodes.length;
      ids.set(node.id, index);
      nodes.push({ label: node.label ?? node.id, shape: node.shape });
    } else if (node.label) {
      nodes[index] = { label: node.label, shape: node.shape };
    }
    return index;
  }
  for (const line of lines) {
    if (line.length > 768) return { failure: "limit" };
    let text = line.trim().replace(/;$/, "").trimEnd();
    if (text.startsWith("%%") && !text.startsWith("%%{")) continue;
    if (/^(?:click|linkStyle|class|classDef|style|subgraph|direction|end)(?:\s|$)/iu.test(text) || text.includes("%%{")) {
      return { failure: "unsupported" };
    }
    const first = readNode(text);
    if (!first) return { failure: "invalid" };
    let from = addNode(first);
    text = first.rest;
    while (text) {
      const connector = /^(-->|---|-\.->|==>)/u.exec(text)?.[0] as keyof typeof connectors | undefined;
      if (!connector) return { failure: "unsupported" };
      text = text.slice(connector.length).trimStart();
      let label = "";
      if (text.startsWith("|")) {
        const close = text.indexOf("|", 1);
        if (close < 0) return { failure: "invalid" };
        const cleaned = labelText(text.slice(1, close));
        if (!cleaned) return { failure: "invalid" };
        label = cleaned;
        text = text.slice(close + 1).trimStart();
      }
      const next = readNode(text);
      if (!next) return { failure: "invalid" };
      const to = addNode(next);
      edges.push({ from, to, label, kind: connectors[connector] });
      if (edges.length > DIAGRAM_MAX_EDGES || nodes.length > DIAGRAM_MAX_NODES) return { failure: "limit" };
      from = to;
      text = next.rest;
    }
    if (nodes.length > DIAGRAM_MAX_NODES) return { failure: "limit" };
  }
  if (!nodes.length) return { failure: "invalid" };

  const downstream: number[][] = nodes.map(() => []);
  const incoming = nodes.map(() => 0);
  const ranks = nodes.map(() => 0);
  for (const { from, to } of edges) { downstream[from].push(to); incoming[to]++; }
  const visit = incoming.flatMap((count, index) => count === 0 ? [index] : []);
  for (const from of visit) {
    for (const to of downstream[from]) {
      ranks[to] = Math.max(ranks[to], ranks[from] + 1);
      if (--incoming[to] === 0) visit.push(to);
    }
  }
  if (visit.length !== nodes.length) return { failure: "unsupported" };

  const margin = 20;
  const lastRank = Math.max(...ranks);
  const counts = Array<number>(lastRank + 1).fill(0);
  for (const rank of ranks) counts[rank]++;
  const crossCount = Math.max(...counts);
  const rankStep = horizontal ? 276 : 142;
  const crossStep = horizontal ? 102 : 216;
  const slots = counts.map(() => 0);
  const graphNodes = nodes.map((node, index) => {
    const rank = ranks[index];
    const along = margin + (reversed ? lastRank - rank : rank) * rankStep;
    const across = margin + ((crossCount - counts[rank]) / 2 + slots[rank]++) * crossStep;
    return { ...node, x: horizontal ? along : across, y: horizontal ? across : along };
  });
  const width = margin * 2 + NODE_WIDTH + (horizontal ? lastRank * rankStep : (crossCount - 1) * crossStep);
  const height = margin * 2 + NODE_HEIGHT + (horizontal ? (crossCount - 1) * crossStep : lastRank * rankStep);
  return { diagram: { nodes: graphNodes, edges, width, height, horizontal } };
}

export function validateDiagramResult(value: unknown): DiagramResult {
  const invalid = { failure: "invalid" } as const;
  if (typeof value !== "object" || value === null) return invalid;
  const reply = value as Partial<{ diagram: WorkspaceDiagram; failure: DiagramFailure }>;
  if (!reply.diagram) {
    return reply.failure === "limit" || reply.failure === "unsupported" || reply.failure === "timeout" ? { failure: reply.failure } : invalid;
  }
  const { nodes, edges, width, height, horizontal } = reply.diagram;
  if (!Array.isArray(nodes) || nodes.length < 1 || nodes.length > DIAGRAM_MAX_NODES || !Array.isArray(edges)
    || edges.length > DIAGRAM_MAX_EDGES || typeof horizontal !== "boolean"
    || !Number.isSafeInteger(width) || width < NODE_WIDTH || width > DIAGRAM_MAX_DIMENSION
    || !Number.isSafeInteger(height) || height < NODE_HEIGHT || height > DIAGRAM_MAX_DIMENSION) return invalid;
  const safeLabel = (label: unknown) => typeof label === "string" && labelText(label) === label;
  if (!nodes.every(node => node && safeLabel(node.label) && supportedShapes.has(node.shape)
    && Number.isSafeInteger(node.x) && node.x >= 0 && node.x + NODE_WIDTH <= width
    && Number.isSafeInteger(node.y) && node.y >= 0 && node.y + NODE_HEIGHT <= height)) return invalid;
  const nodeIndex = (index: number) => Number.isSafeInteger(index) && index >= 0 && index < nodes.length;
  if (!edges.every(edge => edge && nodeIndex(edge.from) && nodeIndex(edge.to) && edge.from !== edge.to
    && supportedEdges.has(edge.kind) && (edge.label === "" || safeLabel(edge.label)))) return invalid;
  return {
    diagram: {
      nodes: nodes.map(({ label, shape, x, y }) => ({ label, shape, x, y })),
      edges: edges.map(({ from, to, label, kind }) => ({ from, to, label, kind })),
      width, height, horizontal,
    },
  };
}
