import {fileLinkReferences,type FileLinkReference} from "./workspace-file-links.ts";
/** Closed A-slice DTO. The native feature and reviewed Core intersection gate the transport. */
export const FILE_PREVIEW_CAPABILITY = "workspace.file-preview.v1";
export type PreviewFormat = "md" | "csv";
export type PreviewAuthority = {scope:string;bindingId:string;formats:readonly PreviewFormat[]};
export type PreviewRef = { referenceId: string; format: PreviewFormat; name: string; bytes: number };
export type PreviewCell = { kind: "text"; display: string; clipped?: true };
export type PreviewContent = { kind: "md"; presentation: "plain"; complete: true; text: string }
  | { kind: "csv"; rows: PreviewCell[][]; shownRows: number; shownColumns: number; totalRows: number; moreRows: boolean; moreColumns: boolean };
export type PreviewReady = { state: "ready"; previewId: string; content: PreviewContent };
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x) && [Object.prototype, null].includes(Object.getPrototypeOf(x));
const exact = (x: Record<string, unknown>, keys: string[]) => Object.keys(x).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(x, k));
const bounded = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max && new TextEncoder().encode(x).length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(x);
const count = (x: unknown, max: number): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= max;
const format = (x: unknown): x is PreviewFormat => x === "md" || x === "csv";
/** Only known, non-duplicate native formats may be offered by the renderer. */
export function previewFormats(value: unknown): PreviewFormat[] {
  return Array.isArray(value) && value.length<=2 && value.every(format) && new Set(value).size===value.length ? [...value] : [];
}
export type PreviewCandidate = {referenceId:string;format:PreviewFormat};
export function parsePreviewCandidate(value:unknown):PreviewCandidate|null {
  if (!record(value) || !exact(value,["referenceId","format"]) || !format(value.format)
    || !id(value.referenceId,"prf",value.format)) return null;
  return {referenceId:value.referenceId as string,format:value.format};
}

const id = (x: unknown, kind: "prf" | "prv", f: PreviewFormat) => typeof x === "string" && x.length === `${kind}1_${f}_`.length + 32 && new RegExp(`^${kind}1_${f}_[0-9a-f]{32}$`, "u").test(x);
export function splitPreviewReferences(value:unknown,text:string,negotiated:boolean):{
  references:FileLinkReference[];candidates:(PreviewCandidate & {start:number;end:number})[]
} {
  if (!negotiated || !record(value) || !exact(value,["references","previewCandidates"]))
    return {references:fileLinkReferences(value,text),candidates:[]};
  const references=fileLinkReferences({references:value.references},text);
  const candidates:(PreviewCandidate & {start:number;end:number})[]=[];
  if (!Array.isArray(value.previewCandidates) || value.previewCandidates.length>24 || !references.length)
    return {references:[],candidates:[]};
  for (const item of value.previewCandidates) {
    if (!record(item) || !exact(item,["referenceId","format","start","end"])) return {references:[],candidates:[]};
    const candidate=parsePreviewCandidate({referenceId:item.referenceId,format:item.format});
    const {start,end}=item;
    if (!candidate || typeof start!=="number" || typeof end!=="number"
      || !references.some(r=>r.start===start && r.end===end)
      || candidates.some(r=>r.referenceId===candidate.referenceId || r.start===start)) return {references:[],candidates:[]};
    candidates.push({...candidate,start,end});
  }
  return {references,candidates};
}
/** New preview metadata belongs outside the existing closed Work card parser. */
export function splitPreviewWork(value:unknown,negotiated:boolean):{work:unknown;candidates:{endSeq:number;candidate:PreviewCandidate}[]} {
  if (!negotiated || !record(value) || !Array.isArray(value.tools)) return {work:value,candidates:[]};
  if (value.tools.length>256) return {work:null,candidates:[]};
  const candidates:{endSeq:number;candidate:PreviewCandidate}[]=[];
  const tools:unknown[]=[];
  for (const tool of value.tools) {
    if (!record(tool) || !Object.hasOwn(tool,"previewCandidate")) {tools.push(tool);continue;}
    const {previewCandidate,...rest}=tool;
    const candidate=parsePreviewCandidate(previewCandidate);
    if (!candidate || !record(rest.ref) || typeof rest.endSeq!=="number" || !Number.isSafeInteger(rest.endSeq)
      || rest.endSeq<0 || candidates.some(row=>row.endSeq===rest.endSeq || row.candidate.referenceId===candidate.referenceId))
      return {work:null,candidates:[]};
    candidates.push({endSeq:rest.endSeq,candidate});tools.push(rest);
  }
  return {work:candidates.length?{...value,tools}:value,candidates};
}
export function parsePreviewRef(x: unknown): PreviewRef | null {
  if (!record(x) || !exact(x, ["referenceId", "format", "name", "bytes"]) || !format(x.format) || !id(x.referenceId, "prf", x.format)
    || !bounded(x.name, 255) || !x.name || /[\/\\:%\p{Cc}\p{Cf}\u2065]/u.test(x.name) || x.name.startsWith(".") || !x.name.toLowerCase().endsWith("." + x.format)
    || !count(x.bytes, x.format === "md" ? 1_000_000 : 5_000_000)) return null;
  return { referenceId: x.referenceId as string, format: x.format, name: x.name, bytes: x.bytes };
}
/** Label from a validated saved reference or Work row only. Metadata, size,
 * actual name and consent still come from native register. */
export function previewCandidateName(candidate:PreviewCandidate,name:string):string|null {
  return parsePreviewRef({...candidate,name,bytes:0})?.name??null;
}
export function parsePreviewReady(x: unknown, f: PreviewFormat): PreviewReady | null {
  if (!record(x) || !exact(x, ["state", "previewId", "content"]) || x.state !== "ready" || !id(x.previewId, "prv", f) || !record(x.content) || x.content.kind !== f) return null;
  const v = x.content;
  let content: PreviewContent;
  if (f === "md") {
    if (!exact(v, ["kind", "presentation", "complete", "text"]) || v.presentation !== "plain" || v.complete !== true || !bounded(v.text, 1_000_000)) return null;
    content = { kind: "md", presentation: "plain", complete: true, text: v.text };
  } else {
    if (!exact(v, ["kind", "rows", "shownRows", "shownColumns", "totalRows", "moreRows", "moreColumns"]) || !Array.isArray(v.rows) || !count(v.shownRows, 200) || !count(v.shownColumns, 50) || !count(v.totalRows, 5_000_000)
      || v.rows.length !== v.shownRows || v.shownRows !== Math.min(v.totalRows, 200) || v.moreRows !== (v.totalRows > 200) || typeof v.moreColumns !== "boolean") return null;
    const rows: PreviewCell[][] = []; let max = 0;
    for (const row of v.rows) {
      if (!Array.isArray(row) || row.length < 1 || row.length > 50) return null;
      const next: PreviewCell[] = [];
      for (const cell of row) {
        if (!record(cell) || cell.kind !== "text" || !bounded(cell.display, 4096)) return null;
        const clipped = Object.prototype.hasOwnProperty.call(cell, "clipped");
        if (!exact(cell, clipped ? ["kind", "display", "clipped"] : ["kind", "display"]) || clipped && cell.clipped !== true) return null;
        next.push(clipped ? { kind: "text", display: cell.display, clipped: true } : { kind: "text", display: cell.display });
      }
      max = Math.max(max, next.length); rows.push(next);
    }
    if (v.shownColumns !== max || v.totalRows === 0 && v.moreColumns) return null;
    content = { kind: "csv", rows, shownRows: v.shownRows, shownColumns: v.shownColumns, totalRows: v.totalRows, moreRows: v.moreRows as boolean, moreColumns: v.moreColumns };
    if (new TextEncoder().encode(JSON.stringify(content)).length > 1024 * 1024) return null;
  }
  return { state: "ready", previewId: x.previewId as string, content };
}
export function visiblePreviewText(text: string) {
  return text.replace(/[\p{Cf}\u2065]/gu, c => { const hex = c.codePointAt(0)!.toString(16); return hex.length <= 4 ? `\\u${hex.padStart(4, "0")}` : `\\u{${hex}}`; });
}
/** Explicit copy uses inert, quoted CSV; all cells (including the header) are text. */
export function previewCsvCopy(rows: readonly (readonly PreviewCell[])[]) {
  return rows.map(row => row.map(({ display }) => {
    const text = visiblePreviewText(display);
    // All nonnumeric cells get a text prefix. This deliberately favors safety over exact spreadsheet import.
    const safe = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(text) ? text : "'" + text;
    return `"${safe.replace(/"/g, '""')}"`;
  }).join(",")).join("\r\n");
}
/** Selection-based message operations must never draw from a preview, including ranges
 * whose ends are in a message but span a preview between them. */
export function messageRangeAllowed(body: HTMLElement, range: Range): boolean {
  if (!body.contains(range.startContainer) || !body.contains(range.endContainer) || body.closest("[data-hara-file-preview]")) return false;
  return !Array.from(body.querySelectorAll("[data-hara-file-preview]")).some(node => range.intersectsNode(node));
}
