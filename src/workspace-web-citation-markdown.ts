import { marked, type Token } from "marked";
import type { RenderedFileLink } from "./workspace-file-links.ts";
import type { WebCitationMarker } from "./workspace-web-search.ts";

export interface CitationPlaceholder { key: string; n: number; label: string }

/** Locate admitted prose by exact lexer raw spans; ambiguity becomes plain text. */
function eligible(text: string, rows: readonly WebCitationMarker[]): Set<WebCitationMarker> {
  const accepted = new Set<WebCitationMarker>();
  const blocks = marked.lexer(text, { gfm: true, breaks: true });
  const children = (token: Token): Token[] => (token as { tokens?: Token[]; items?: Token[] }).tokens ??
    (token as { items?: Token[] }).items ?? [];
  let examined=0;
  const containsHTML = (token:Token,depth=0): boolean => ++examined>4096 || depth>32 || token.type==="html" ||
    children(token).some(child=>containsHTML(child,depth+1));
  const containers = new Set(["paragraph","heading","text","strong","em","del","blockquote","list","list_item"]);
  function visit(token:Token, offset:number, depth=0) {
    if (depth>32 || !containers.has(token.type) || text.slice(offset,offset+token.raw.length)!==token.raw) return;
    const nested=children(token);
    if (!nested.length) {
      if (token.type==="text") for (const row of rows)
        if (row.start>=offset && row.end<=offset+token.raw.length && text.slice(row.start,row.end)===`[${row.n}]`) accepted.add(row);
      return;
    }
    // Only map exact, ordered child raw slices. A repeated/ambiguous raw region, normalized
    // indentation or an unrecognized wrapper cannot manufacture a different citation position.
    let cursor=0;
    const located:{token:Token;offset:number}[]=[];
    for (const child of nested) {
      if (!child.raw) return;
      const index=token.raw.indexOf(child.raw,cursor);
      if (index<0 || (index!==cursor && token.raw.indexOf(child.raw,index+1)>=0)) return;
      located.push({token:child,offset:offset+index});cursor=index+child.raw.length;
    }
    for(const item of located) visit(item.token,item.offset,depth+1);
  }
  let offset=0;
  for (const block of blocks) {
    if (text.slice(offset,offset+block.raw.length)!==block.raw) break;
    if(!containsHTML(block)) visit(block,offset);offset+=block.raw.length;
  }
  return accepted;
}

/** Match only exact offsets in the original settled reply, compose with known P2 substitutions. */
export function citationMarkdown(original: string, current: string, markers: readonly WebCitationMarker[],
  nonce: string, links: readonly RenderedFileLink[] = []): { text: string; placeholders: CitationPlaceholder[] } {
  if (!markers.length || markers.length>64 || original.length>128*1024 || !/^[a-z0-9]{16,64}$/u.test(nonce)) return { text: current, placeholders: [] };
  let previous = 0, rebuilt = "";
  const edits: {start:number;end:number;replacement:string}[] = [];
  for (const link of links) {
    const {start,end} = link;
    if (start === undefined || end === undefined || start < previous || end <= start || original.slice(start,end) !== link.label) return {text:current,placeholders:[]};
    rebuilt += original.slice(previous,start) + link.marker;
    edits.push({start,end,replacement:link.marker}); previous = end;
  }
  if (rebuilt + original.slice(previous) !== current) return {text:current,placeholders:[]};
  let prose:Set<WebCitationMarker>;
  try { prose=eligible(original, markers); } catch { return {text:current,placeholders:[]}; }
  const placeholders:CitationPlaceholder[] = [];
  for (const [i,row] of markers.entries()) {
    if (!prose.has(row) || edits.some(edit=>row.start < edit.end && row.end > edit.start)) continue;
    const key = `HARAWEB${nonce}C${i}END`;
    if (current.includes(key) || original.includes(key)) return {text:current,placeholders:[]};
    placeholders.push({key,n:row.n,label:`[${row.n}]`});
    edits.push({start:row.start,end:row.end,replacement:key});
  }
  let text = "", end = 0;
  for(const edit of edits.sort((a,b)=>a.start-b.start)) {
    if (edit.start < end) return {text:current,placeholders:[]};
    text += original.slice(end,edit.start) + edit.replacement; end=edit.end;
  }
  return {text:text + original.slice(end),placeholders};
}
