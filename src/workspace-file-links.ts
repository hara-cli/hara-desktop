export const FILE_LINKS_CAPABILITY = "workspace.file-links.v1";
export interface SavedFileLinkSource { historyIndex: number; digest: string }
export interface FileLinkReference { referenceId: string; start: number; end: number }
export interface RenderedFileLink { id: string; label: string; marker: string; start?: number; end?: number }
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
export function opaqueFileLinkId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}
export function fileLinkSource(value: unknown, historyIndex: number): SavedFileLinkSource | undefined {
  if (!record(value) || Object.keys(value).length !== 2 || !Number.isSafeInteger(historyIndex)
    || historyIndex < 0 || value.historyIndex !== historyIndex || typeof value.digest !== "string" || !/^[a-f0-9]{64}$/.test(value.digest)) return;
  return { historyIndex, digest: value.digest };
}
export function fileLinkReferences(value: unknown, text: string): FileLinkReference[] {
  if (!record(value) || Object.keys(value).length !== 1 || !Array.isArray(value.references) || value.references.length > 24
    || text.length > 64 * 1024) return [];
  const results: FileLinkReference[] = [];
  let previousEnd = 0;
  for (const ref of value.references) {
    if (!record(ref) || Object.keys(ref).length !== 3 || !opaqueFileLinkId(ref.referenceId)
      || typeof ref.start !== "number" || typeof ref.end !== "number" || !Number.isSafeInteger(ref.start)
      || !Number.isSafeInteger(ref.end) || ref.start < previousEnd || ref.start >= ref.end || ref.end > text.length
      || results.some(row => row.referenceId === ref.referenceId)
      || !/^\/[^<>\[\]\\\x00-\x1f]+:[1-9]\d{0,6}$/u.test(text.slice(ref.start, ref.end))) return [];
    results.push({ referenceId: ref.referenceId, start: ref.start, end: ref.end });
    previousEnd = ref.end;
  }
  return results;
}
export interface FileLinkPreview { firstLine: number; text: string }
export function fileLinkPreview(value: unknown): FileLinkPreview | null {
  if (!record(value) || Object.keys(value).length !== 2 || typeof value.firstLine !== "number" || !Number.isSafeInteger(value.firstLine)
    || value.firstLine < 1 || value.firstLine > 1_000_000 || typeof value.text !== "string" || new TextEncoder().encode(value.text).length > 64 * 1024
    || (value.text.match(/\n/g)?.length ?? 0) > 201) return null;
  return { firstLine: value.firstLine, text: value.text };
}
