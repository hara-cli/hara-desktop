/**
 * Settings «Advanced» and attention helpers (Jeff 2026-11-11, settings IA audit §2).
 *
 * - The expanded/collapsed state of each page's single «Advanced» section is a UI preference of
 *   this Mac only: it is never synced and never written into workspace settings. Storage may be
 *   unavailable (private window, blocked site data); every access is guarded and falls back to
 *   «collapsed».
 * - Attention is derived, never stored: a page has attention while one of its states needs the
 *   user (update ready, key invalid, review pending…). Each page slice adds its own sources.
 */
export const ADVANCED_STORAGE_KEY = "hara.settings.advanced.v1";

type StorageLike = Pick<Storage, "getItem" | "setItem">;
function storage(): StorageLike | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
function readAll(store: StorageLike | null): Record<string, boolean> {
  if (!store) return {};
  try {
    const value: unknown = JSON.parse(store.getItem(ADVANCED_STORAGE_KEY) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  } catch { return {}; }
}

export function loadAdvancedOpen(page: string, store: StorageLike | null = storage()): boolean {
  return readAll(store)[page] === true;
}

export function saveAdvancedOpen(page: string, open: boolean, store: StorageLike | null = storage()): void {
  if (!store) return;
  try {
    const next = { ...readAll(store) };
    if (open) next[page] = true; else delete next[page];
    store.setItem(ADVANCED_STORAGE_KEY, JSON.stringify(next));
  } catch { /* the current view still reflects the toggle */ }
}

export interface SettingsAttentionInput {
  /** Software update needs the user (download ready, restart pending…); see `hasUpdateAttention`. */
  updateAttention: boolean;
  /** Current workspace's model connections, when loaded. */
  connections?: ConnectionAttentionSource;
}
type ConnectionAttentionRow = {
  id?: string; status?: string; keyState?: string; keySaved?: boolean; credentialRequired?: boolean; cleanupPending?: boolean;
};
export interface ConnectionAttentionSource<Row extends ConnectionAttentionRow = ConnectionAttentionRow> {
  activeConnectionId?: string | null; defaultConnectionId?: string | null;
  migrationPending?: boolean; recovered?: boolean;
  connections: readonly Row[];
}
/** These plan names identify the saved address only (Core providers/volcengine.ts). */
export const CONNECTION_PLAN_PRESETS = {
  agentPlan: { baseURL: "https://ark.cn-beijing.volces.com/api/plan/v3", model: "auto" },
  codingPlan: { baseURL: "https://ark.cn-beijing.volces.com/api/coding/v3", model: "ark-code-latest" },
} as const;

export function knownConnectionPlan(baseURL: string | undefined, provider: string | undefined): keyof typeof CONNECTION_PLAN_PRESETS | null {
  if (provider !== "openai") return null;
  switch (baseURL) {
    case CONNECTION_PLAN_PRESETS.agentPlan.baseURL: return "agentPlan";
    case CONNECTION_PLAN_PRESETS.codingPlan.baseURL: return "codingPlan";
    default: return null;
  }
}
export function currentConnectionId(value: ConnectionAttentionSource): string | null {
  return value.activeConnectionId ?? value.defaultConnectionId ?? null;
}
export function connectionKeyIssue(row: ConnectionAttentionRow): "missing" | "invalid" | null {
  if (row.credentialRequired || row.keySaved === false) return "missing";
  return row.keyState === "invalid" ? "invalid" : null;
}
/** Only the current connection is projected by this Core. Other key issues stay on their rows. */
export function currentConnectionKeyIssue<Row extends ConnectionAttentionRow>(value: ConnectionAttentionSource<Row>): Row | undefined {
  const id = currentConnectionId(value);
  if (!id || value.migrationPending) return undefined;
  return value.connections.find(row => row.id === id && row.status === "active" && connectionKeyIssue(row));
}

/** Pinned bars for migration, the current connection's key and pending credential cleanup. */
export function connectionsNeedAttention(value: ConnectionAttentionSource | undefined): boolean {
  if (!value) return false;
  return Boolean(value.migrationPending && !value.recovered || currentConnectionKeyIssue(value)
    || value.connections.some(row => row.cleanupPending));
}

/** Pages whose nav item (and overview card) carry an attention dot. */
export function settingsAttentionPages(input: SettingsAttentionInput): ReadonlySet<string> {
  const pages = new Set<string>();
  if (input.updateAttention) pages.add("updates");
  if (connectionsNeedAttention(input.connections)) pages.add("connections");
  return pages;
}
