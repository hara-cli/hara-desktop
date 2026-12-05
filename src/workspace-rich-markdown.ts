import { type Token } from "marked";
import { DIAGRAMS_PER_REPLY } from "./workspace-diagram.ts";
import { isCompleteWorkspaceDiagram } from "./workspace-diagram-markdown.ts";
import { isCompleteWorkspaceMathBlock, lexWorkspaceMath } from "./workspace-math-markdown.ts";
import type { makeT } from "./i18n";
import type { SyntaxToken } from "./workspace-syntax";
import { MAX_WORKSPACE_CODE_BYTES, requestWorkspaceSyntax, workspaceCodeTooLong } from "./workspace-syntax-client.ts";

type T = ReturnType<typeof makeT>;

function expandButton(container: HTMLElement, t: T, rows: number, update: (expanded: boolean) => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "md-rich-toggle";
  let expanded = false;
  const render = () => {
    button.textContent = expanded ? t("ws.rich.collapse") : t("ws.rich.expandRows", { n: rows });
    button.setAttribute("aria-expanded", String(expanded));
    update(expanded);
  };
  button.onclick = () => { expanded = !expanded; render(); };
  render();
  container.append(button);
}

function wrap(node: HTMLElement, className: string) {
  const group = document.createElement("div");
  group.className = className;
  node.before(group);
  group.append(node);
  return group;
}

function paintSyntax(code: HTMLElement, source: string, lines: SyntaxToken[][]) {
  if (lines.map(line => line.map(token => token.content).join("")).join("\n") !== source) return;
  const result = document.createDocumentFragment();
  lines.forEach((line, index) => {
    if (index) result.append("\n");
    for (const token of line) {
      if (!token.category) { result.append(token.content); continue; }
      const span = document.createElement("span");
      span.className = "md-syntax-" + token.category;
      span.textContent = token.content;
      result.append(span);
    }
  });
  code.replaceChildren(result);
}

export type WorkspaceCodeCopyTarget = { node: HTMLElement; text: string };

export function prepareWorkspaceMarkdown(root: HTMLElement, t: T) {
  const visible: Array<{ element: HTMLElement; paint: () => void }> = [];
  const disposals: Array<() => void> = [];
  const copyTargets: WorkspaceCodeCopyTarget[] = [];
  const syntaxScope = new AbortController();
  for (const pre of root.querySelectorAll<HTMLPreElement>("pre")) {
    const code = pre.querySelector<HTMLElement>(":scope > code");
    if (!code) continue;
    // The original snippet is kept as text and remains the source used by Copy.
    const original = code.textContent ?? "";
    const source = original.replace(/\n$/, "");
    const lines = source.split("\n");
    const className = [...code.classList].find(value => /^language-[a-z0-9_+#.-]{1,32}$/i.test(value));
    const language = className?.slice("language-".length).toLowerCase() ?? "";
    const group = wrap(pre, "md-rich-block md-rich-code");
    const header = document.createElement("div");
    header.className = "md-rich-code-header";
    const label = document.createElement("span");
    label.textContent = language || t("ws.rich.code");
    header.append(label);
    group.prepend(header);
    copyTargets.push({ node: header, text: original });
    pre.tabIndex = 0;
    pre.setAttribute("aria-label", t("ws.rich.codeScroll"));
    disposals.push(() => { group.replaceWith(pre); pre.removeAttribute("tabindex"); pre.removeAttribute("aria-label"); });
    const tooLong = workspaceCodeTooLong(source, lines);
    if (tooLong) {
      const notice = document.createElement("p");
      notice.className = "md-rich-code-note";
      notice.textContent = t("ws.rich.tooLong");
      pre.before(notice);
    }
    if (lines.length > 16) expandButton(group, t, lines.length, expanded => pre.classList.toggle("is-folded", !expanded));
    if (!tooLong && language && language !== "hara-chart" && source) visible.push({ element: pre, paint: () => {
      void requestWorkspaceSyntax(source, language, syntaxScope.signal).then(lines => {
        if (!syntaxScope.signal.aborted && lines && root.contains(code)) {
          paintSyntax(code, source, lines);
          if (code.textContent === source) code.append("\n");
        }
      });
    } });
  }
  for (const table of root.querySelectorAll<HTMLTableElement>("table")) {
    const scroll = wrap(table, "md-rich-table-scroll");
    const group = wrap(scroll, "md-rich-block md-rich-table");
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", t("ws.rich.tableScroll"));
    const sections = Array.from(table.tBodies);
    const rows = sections.flatMap(section => Array.from(section.rows));
    const heading = table.tHead?.rows[0];
    if (heading) Array.from(heading.cells).forEach(cell => cell.setAttribute("scope", "col"));
    const numericColumns = new Set<number>();
    const number = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?%?$/;
    for (let index = 1; index < (heading?.cells.length ?? 0); index++) {
      const values = rows.map(row => row.cells[index]).filter((cell): cell is HTMLTableCellElement => Boolean(cell?.textContent?.trim()));
      if (values.length && values.every(cell => number.test(cell.textContent!.trim()))) numericColumns.add(index);
    }
    for (const row of rows) {
      const first = row.cells[0];
      if (first?.tagName === "TD") {
        const label = document.createElement("th");
        for (const attr of first.attributes) label.setAttribute(attr.name, attr.value);
        label.scope = "row";
        label.append(...first.childNodes);
        first.replaceWith(label);
      }
      for (const index of numericColumns) {
        const cell = row.cells[index];
        if (!cell) continue;
        cell.classList.add("md-rich-number");
        if (cell.childNodes.length !== 1 || cell.firstChild?.nodeType !== Node.TEXT_NODE) continue;
        // Preserve the decimal and suffix as written. Insert only a grouping separator.
        cell.textContent = cell.textContent!.replace(/^(\s*[+-]?)(\d+)/,
          (_, sign: string, digits: string) => sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ","));
      }
    }
    for (const index of numericColumns) heading?.cells[index]?.classList.add("md-rich-number");
    const updateEdges = () => {
      const end = scroll.scrollWidth - scroll.clientWidth;
      group.classList.toggle("has-start", scroll.scrollLeft > 1);
      group.classList.toggle("has-end", end - scroll.scrollLeft > 1);
    };
    scroll.addEventListener("scroll", updateEdges, { passive: true });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(updateEdges) : null;
    observer?.observe(scroll);
    observer?.observe(table);
    updateEdges();
    if (rows.length > 12) expandButton(group, t, rows.length, expanded => rows.slice(10).forEach(row => { row.hidden = !expanded; }));
    disposals.push(() => { observer?.disconnect(); scroll.removeEventListener("scroll", updateEdges); group.replaceWith(table); });
  }
  const visibility = typeof IntersectionObserver === "function" && visible.length
    ? new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        visibility?.unobserve(entry.target);
        visible.find(item => item.element === entry.target)?.paint();
      }
    }) : null;
  for (const item of visible) if (visibility) visibility.observe(item.element); else item.paint();
  return { copyTargets, dispose() {
    syntaxScope.abort();
    visibility?.disconnect();
    disposals.forEach(dispose => dispose());
  } };
}

function codeFenceClosed(raw: string): boolean | null {
  const fence = /^ {0,3}(`{3,}|~{3,})[^\n]*\n/.exec(raw)?.[1];
  if (!fence) return null;
  const trimmed = raw.trimEnd();
  const closing = trimmed.slice(trimmed.lastIndexOf("\n") + 1);
  return new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \t]*$`).test(closing);
}

export type WorkspaceRichStreamSection = { text: string; tokens: Token[]; renderingKey: string; diagrams: boolean };

/** Preserve reference resolution across sections while giving each complete block its own Markdown root. */
export function workspaceRichStreamSections(prefix: string): WorkspaceRichStreamSection[] {
  if (!prefix) return [];
  const tokens = lexWorkspaceMath(prefix);
  const sections: WorkspaceRichStreamSection[] = [];
  let start = 0;
  let diagrams = 0;
  for (const [index, token] of tokens.entries()) {
    const isMathBlock = isCompleteWorkspaceMathBlock(token);
    if (!isMathBlock && token.type !== "table" && (token.type !== "code" || !codeFenceClosed(token.raw))) continue;
    const diagram = isCompleteWorkspaceDiagram(token);
    if (diagram) diagrams++;
    const group = tokens.slice(start, index + 1);
    // The source covers raw text. Compare the resolved tokens separately so only
    // sections that use a newly defined reference need to update.
    sections.push({ text: group.map(row => row.raw).join("").trimEnd(), tokens: group,
      renderingKey: JSON.stringify(group, (key, value) => key === "raw" ? undefined : value),
      diagrams: diagram && diagrams <= DIAGRAMS_PER_REPLY });
    start = index + 1;
  }
  return sections;
}

/** During streaming, render only complete rich blocks. The unfinished suffix stays text. */
export function workspaceRichStreamBoundary(text: string): number {
  if (text.length > MAX_WORKSPACE_CODE_BYTES || !text.includes("\n") || !/[~`|$]/.test(text)) return 0;
  let offset = 0, boundary = 0;
  let tokens;
  try { tokens = lexWorkspaceMath(text); } catch { return 0; }
  for (const token of tokens) {
    offset += token.raw.length;
    if (isCompleteWorkspaceMathBlock(token)) {
      boundary = offset;
    } else if (token.type === "code") {
      const closed = codeFenceClosed(token.raw);
      if (closed === null) continue;
      if (!closed) break;
      boundary = offset;
    } else if (token.type === "table") {
      if (!/\n[ \t]*\n[ \t]*$/.test(token.raw) && !/^\n[ \t]*\n/.test(text.slice(offset)) && offset >= text.trimEnd().length) break;
      boundary = offset;
    } else if (/^ {0,3}\$\$/.test(token.raw)) {
      // Unclosed $$ block stays plain text until closed.
      break;
    }
  }
  return boundary;
}
