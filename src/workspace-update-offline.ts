// HARA-FB-001698: Desktop updates must still reach users whose Workspace engine cannot start or attach.
// Check, signed download and install use only the native updater; the engine's idle lease is replaced
// by a native lease that excludes app-owned engine startup through install and restart.
import { WorkspaceUpdater, updateDefaults, type UpdateHandle, type UpdateLease, type UpdatePreferences } from "./workspace-updater-state.ts";

export const LOCAL_UPDATE_PREFERENCES_KEY = "hara.desktopUpdatePreferences";
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
const version = (value: unknown) => typeof value === "string" && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(value);

/** Transport-level absence only. A live engine's refusal (busy, admission race) is never "unreachable". */
export function engineUnreachable(error: unknown) {
  const key = (error as { messageKey?: unknown } | null)?.messageKey;
  return key === "ws.rpc.notConnected" || key === "ws.rpc.transportLost";
}

export function readLocalUpdatePreferences(storage: Storage | null): UpdatePreferences {
  try {
    const value = JSON.parse(storage?.getItem(LOCAL_UPDATE_PREFERENCES_KEY) ?? "null");
    if (!value || typeof value !== "object" || typeof value.autoCheck !== "boolean") return updateDefaults();
    return { autoCheck: value.autoCheck, lastChecked: Number.isSafeInteger(value.lastChecked) ? value.lastChecked : null,
      skippedVersion: version(value.skippedVersion) ? value.skippedVersion : null,
      snooze: value.snooze && version(value.snooze.version) && Number.isSafeInteger(value.snooze.until) ? { version: value.snooze.version, until: value.snooze.until } : null };
  } catch { return updateDefaults(); }
}

export function writeLocalUpdatePreferences(storage: Storage | null, value: UpdatePreferences) {
  try { storage?.setItem(LOCAL_UPDATE_PREFERENCES_KEY, JSON.stringify(value)); } catch { /* the in-memory value still applies */ }
}

/** Fall back to the native answer only when the engine is unreachable AND natively shown stopped. */
export async function withEngineOffline<T>(primary: () => Promise<T>, offline: T, engineStopped: () => Promise<boolean>): Promise<T> {
  try { return await primary(); }
  catch (error) {
    if (engineUnreachable(error) && await engineStopped().catch(() => false)) return offline;
    throw error;
  }
}

/** Bind the lease to the exact startup snapshot, including across late RPC replies. */
export async function prepareWorkspaceUpdate<Model>(
  getStartup: () => { model: Model | null; phase: string },
  prepareOnline: (model: Model) => Promise<UpdateLease>,
  prepareOffline: () => Promise<UpdateLease>,
): Promise<UpdateLease> {
  const startup = getStartup();
  const isCurrent = () => getStartup() === startup;
  if (startup.phase !== "ready" && startup.phase !== "failed" && startup.phase !== "disconnected") {
    throw new Error("Workspace engine startup is in progress");
  }
  let lease: UpdateLease;
  try {
    lease = startup.model ? await prepareOnline(startup.model) : await prepareOffline();
  } catch (error) {
    if (!startup.model || !isCurrent() || !engineUnreachable(error)) throw error;
    lease = await prepareOffline();
  }
  return { release: lease.release, isCurrent };
}

/** Updater for the startup-failure screen, where no engine RPC exists at all. */
export function createEngineFreeUpdater(deps: { check(): Promise<UpdateHandle | null>; engineStopped(): Promise<boolean>; prepare(): Promise<UpdateLease>; restart(): Promise<void>;
  storage: Storage | null; error(error: unknown): string; now?: () => number; publicUpdatesAllowed?: () => boolean }) {
  const stopped = () => deps.engineStopped().catch(() => false);
  return new WorkspaceUpdater({
    check: deps.check, restart: deps.restart, error: deps.error, now: deps.now, publicUpdatesAllowed: deps.publicUpdatesAllowed,
    load: async () => readLocalUpdatePreferences(deps.storage),
    save: async value => writeLocalUpdatePreferences(deps.storage, value),
    activity: async () => ({ running: await stopped() ? 0 : 1 }),
    prepare: deps.prepare,
  });
}
