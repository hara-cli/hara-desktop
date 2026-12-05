// Verified web-search projection; parsing has no network or opener side effects.
export const CHAT_WORK_WEB_SEARCH_CAPABILITY = "workspace.chat-work.web-search.v1";
export const LIVE_WEB_SEARCH_CAPABILITY = "workspace.live-trace.web-search.v1";
export const WEB_HIDDEN = "\u2063HIDDEN\u2063";
export interface WebSource { n: number; url: string; domain: string; title: string }
export interface WebSearchStep { seq: number; query: string; sources: WebSource[]; hiddenSources?: number; truncated?: true }
export interface WebCitationMarker { n: number; start: number; end: number }
type SearchReport = { events: readonly { seq: number; kind: string; phase: string; toolName: string | null; source?: string }[] };
const control = /[\p{Cc}\p{Cf}\p{Cs}]/u;
const obj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const fields = (v: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every(k => Object.hasOwn(v,k)) && Object.keys(v).every(k => required.includes(k) || optional.includes(k));
const int = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const line = (v: unknown, limit: number): v is string => typeof v === "string" && !!v.trim() && v.length <= limit * 2 && [...v].length <= limit && !control.test(v);
const credentialName = /^(?:x-amz-[a-z0-9-]+|x-goog-[a-z0-9-]+|signature|sig|se|sv|sp|sr|st|spr|ske|skt|skv|skoid|sktid|access[-_]?token|id[-_]?token|refresh[-_]?token|jwt|assertion|ticket|api[-_]?key|apikey|token|key|secret|client[-_]?secret|pass(?:word|wd)?|pwd|auth(?:orization)?|code|session(?:[-_]?id)?|cookie|credentials?|private[-_]?key|webhook[-_]?secret|bearer)$/iu;
const credentialValue = /(?:\b(?:sk[-_][A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|A(?:KIA|SIA)[0-9A-Z]{16})\b|\bBearer\s+[A-Za-z0-9._~+/=-]{8,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(?:^|[\s"'&;?])(?:api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|password|passwd|secret|token|authorization)\s*[:=]\s*[^\s"'&;]{4,})/iu;
const suspicious = (s: string) => control.test(s) || credentialValue.test(s) || credentialValue.test(s.normalize("NFKC"));
function blockedHost(host: string) {
  const plain = host.replace(/\.+$/u,"");
  // First slice rejects all literal IPv6 and non-global IPv4; no DNS or remote lookups.
  if (!plain.includes(".") || plain.includes(":") || /(?:^|\.)(?:localhost|local|internal)$/u.test(plain)) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/u.test(plain)) {
    const [a,b,c] = plain.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b <= 127 ||
      a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0 || b === 88 && c === 99) ||
      a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113;
  }
  return false;
}
function safeURL(url: URL, depth = 0): boolean {
  if (depth > 2 || url.protocol !== "https:" || url.username || url.password ||
    !url.hostname || url.hostname.length > 128 || blockedHost(url.hostname)) return false;
  for (const raw of [url.pathname, url.hash]) {
    if (suspicious(raw) || suspicious(decodeURIComponent(raw))) return false;
  }
  const names: string[] = [];
  for (const [key,value] of url.searchParams) {
    const decoded = decodeURIComponent(value), decodedKey = decodeURIComponent(key);
    if (credentialName.test(key) || credentialName.test(key.normalize("NFKC")) || credentialName.test(decodedKey.normalize("NFKC")) || suspicious(key) || suspicious(decodedKey) ||
      suspicious(value) || suspicious(decoded)) return false;
    names.push(key.toLowerCase());
    if (/^https?:\/\//iu.test(decoded.trim()) && !safeURL(new URL(decoded.trim()), depth + 1)) return false;
  }
  return !(names.includes("expires") && names.some(k => /(?:sig|sign|token|key|auth|policy|awsaccesskeyid)/iu.test(k)));
}
export function parseWebSource(value: unknown): WebSource | null {
  if (!obj(value) || !fields(value, ["n","url","domain","title"]) || !int(value.n,1,32) ||
      typeof value.url !== "string" || !value.url || value.url.length > 512 || /\s/u.test(value.url) || control.test(value.url) ||
      typeof value.domain !== "string" || !line(value.title,120) || suspicious(value.title)) return null;
  try {
    const url = new URL(value.url);
    if (url.href !== value.url || url.hostname !== value.domain || !safeURL(url)) return null;
    return {n:value.n,url:value.url,domain:value.domain,title:value.title};
  } catch { return null; }
}
// Source indices are global to the attempt. Verified searches must match unique tool starts.
export function parseWebSearches(value: unknown, report: SearchReport): WebSearchStep[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 16) return null;
  const result: WebSearchStep[] = [];
  const byN = new Map<number,string>(), byURL = new Map<string,number>();
  let previous = 0, count = 0;
  for (const row of value) {
    if (!obj(row) || !fields(row,["seq","query","sources"],["hiddenSources","truncated"]) ||
        !int(row.seq,previous+1,1_000_000) ||
        (row.query !== WEB_HIDDEN && (!line(row.query,80) || suspicious(row.query))) ||
        !Array.isArray(row.sources) || row.sources.length > 8 ||
        (Object.hasOwn(row,"hiddenSources") && !int(row.hiddenSources,1,1000)) ||
        (Object.hasOwn(row,"truncated") && row.truncated !== true) ||
        report.events.filter(e=>e.seq === row.seq && e.kind === "tool_call" && e.phase === "start" && e.toolName === "web_search").length !== 1) return null;
    const sources: WebSource[] = [], stepURLs = new Set<string>();
    for (const raw of row.sources) {
      const source = parseWebSource(raw);
      if (!source || stepURLs.has(source.url) || (byN.has(source.n) && byN.get(source.n)!==source.url) ||
          (byURL.has(source.url) && byURL.get(source.url)!==source.n) || ++count > 32) return null;
      stepURLs.add(source.url); byN.set(source.n,source.url); byURL.set(source.url,source.n); sources.push(source);
    }
    result.push({seq:row.seq,query:row.query as string,sources,
      ...(typeof row.hiddenSources === "number" ? {hiddenSources:row.hiddenSources} : {}),
      ...(row.truncated === true ? {truncated:true as const} : {})});
    previous=row.seq;
  }
  return result;
}
export function parseWebMarkers(value:unknown, searches: readonly WebSearchStep[], report:SearchReport,text:string): WebCitationMarker[] | null {
  if (!Array.isArray(value) || !value.length || value.length>64 || searches.length!==1 ||
    searches[0].hiddenSources || searches[0].truncated ||
    !report.events.some(e=>e.seq===searches[0].seq && e.source==="host" && e.kind==="tool_call" && e.phase==="start" && e.toolName==="web_search")) return null;
  const valid=new Set(searches[0].sources.map(x=>x.n));
  if (searches[0].sources.some((s,i)=>s.n!==i+1)) return null;
  const result:WebCitationMarker[]=[];
  let prev=0;
  for (const row of value) {
    if (!obj(row) || !fields(row,["n","start","end"]) || !int(row.n,1,32) || !valid.has(row.n) ||
        !int(row.start,prev,text.length) || !int(row.end,row.start+1,text.length) ||
        text.slice(row.start,row.end)!==`[${row.n}]`) return null;
    result.push({n:row.n,start:row.start,end:row.end}); prev=row.end;
  }
  return result;
}
export function webSourceList(searches:readonly WebSearchStep[]) {
  return [...new Map(searches.flatMap(step=>step.sources).map(source=>[source.n,source])).values()].sort((a,b)=>a.n-b.n);
}
