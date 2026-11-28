export interface UpdatePreferences { autoCheck: boolean; lastChecked: number | null; skippedVersion: string | null; snooze: { version: string; until: number } | null }
export type UpdateProgress = { event: "Started"; data: { contentLength?: number } } | { event: "Progress"; data: { chunkLength: number } } | { event: "Finished" };
export interface UpdateHandle { version: string; body?: string; download(progress: (event: UpdateProgress) => void): Promise<void>; install(): Promise<void>; close(): Promise<void> }
export interface UpdateView { phase: "idle" | "latest" | "checking" | "available" | "downloading" | "ready" | "error"; version: string; notes: string; downloaded: number; total: number | null;
  notice: boolean; message: string; preferences: UpdatePreferences; installing: boolean;
  checkedAt: number | null; failure: "check" | "automatic" | "download" | null; preferenceMessage: string }
export const UPDATE_INTERVAL = 6 * 60 * 60 * 1000;
export const UPDATE_SNOOZE_KEY = "hara.desktopUpdateSnooze";
export const updateDefaults = (): UpdatePreferences => ({ autoCheck: true, lastChecked: null, skippedVersion: null, snooze: null });
const validVersion = (value: string) => /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(value);
export function newerVersion(next: string, previous: string) {
  if (!validVersion(next) || !validVersion(previous)) return false;
  const [a, preA] = next.split("-"), [b, preB] = previous.split("-");
  const na = a.split(".").map(Number), nb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (na[i] !== nb[i]) return na[i] > nb[i];
  if (!preA || !preB) return Boolean(!preA && preB);
  const pa = preA.split("."), pb = preB.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue; if (pa[i] === undefined || pb[i] === undefined) return pb[i] === undefined;
    return /^\d+$/.test(pa[i]) && /^\d+$/.test(pb[i]) ? Number(pa[i]) > Number(pb[i]) : pa[i] > pb[i];
  }
  return false;
}
export function shouldNotify(version: string, prefs: UpdatePreferences, now: number) {
  return !(prefs.skippedVersion && !newerVersion(version, prefs.skippedVersion)) && !(prefs.snooze?.version === version && prefs.snooze.until > now);
}
export function hasUpdateAttention(view: UpdateView) { return view.phase === "ready" || (view.phase === "error" && view.notice) || view.phase === "available"
  && !(view.preferences.skippedVersion && !newerVersion(view.version, view.preferences.skippedVersion)); }
export interface UpdateLease { isCurrent?: () => boolean; release(): Promise<void> }
interface Dependencies { check(): Promise<UpdateHandle | null>; load(): Promise<UpdatePreferences>; save(value: UpdatePreferences, patch: Partial<UpdatePreferences>): Promise<void>;
  activity(): Promise<{ running: number }>; prepare(): Promise<UpdateLease>; restart(): Promise<void>; error(error: unknown, phase?: "download"): string; now?: () => number; publicUpdatesAllowed?: () => boolean }
/** One owner for timers, checks and signed downloads. No background install or automatic resend. */
export class WorkspaceUpdater {
  private value: UpdateView = { phase: "idle", version: "", notes: "", downloaded: 0, total: null, notice: false,
    message: "", checkedAt: null, failure: null, preferenceMessage: "", preferences: updateDefaults(), installing: false };
  private readonly listeners = new Set<() => void>();
  private handle: UpdateHandle | null = null;
  private disposed = false;
  private operation: "check" | "download" | "restart" | null = null;
  private manualCheck = false;
  private noticeDismissed = false;
  private first?: ReturnType<typeof setTimeout>;
  private timer?: ReturnType<typeof setInterval>;
  private nextCheck = Infinity;
  private lifecycle = 0;
  private startAttempt = 0;
  private preferenceQueue: Promise<void> = Promise.resolve();
  private readonly deps: Dependencies;
  constructor(deps: Dependencies) { this.deps = deps; }
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private allowed() { return !this.disposed && this.deps.publicUpdatesAllowed?.() !== false; }
  private current(owner: number) { return owner === this.lifecycle && this.allowed(); }
  private now() { return this.deps.now?.() ?? Date.now(); }
  private update(next: Partial<UpdateView>) { if (this.disposed) return; this.value = { ...this.value, ...next }; this.listeners.forEach(listener => listener()); }
  async start() {
    if (this.deps.publicUpdatesAllowed?.() === false) return;
    const owner = this.lifecycle, attempt = ++this.startAttempt;
    const initialPreferences = this.value.preferences;
    const starting = () => this.current(owner) && attempt === this.startAttempt;
    this.disposed = false; clearTimeout(this.first); clearInterval(this.timer);
    try {
      const preferences = await this.deps.load();
      if (!starting()) return;
      const current = this.value.preferences;
      this.update({ preferences: {
        autoCheck: current.autoCheck === initialPreferences.autoCheck ? preferences.autoCheck : current.autoCheck,
        lastChecked: current.lastChecked ?? preferences.lastChecked,
        skippedVersion: current.skippedVersion === initialPreferences.skippedVersion ? preferences.skippedVersion : current.skippedVersion,
        snooze: current.snooze === initialPreferences.snooze ? preferences.snooze : current.snooze,
      } });
    } catch {
      if (starting() && this.value.preferences === initialPreferences) {
        this.update({ preferences: { ...updateDefaults(), autoCheck: false }, preferenceMessage: "ws.updates.preferencesUnread" });
      }
    }
    if (!starting()) return;
    if (this.nextCheck === Infinity) this.nextCheck = this.now() + 30000;
    this.first = setTimeout(() => { void this.wake(); }, 30000);
    this.timer = setInterval(() => { void this.wake(); }, 60000);
  }
  async refreshPreferences() {
    const owner = this.lifecycle;
    const previous = this.value.preferences;
    try {
      const preferences = await this.deps.load();
      if (this.current(owner) && this.value.preferences === previous) this.update({ preferences });
    } catch {
      if (this.current(owner)) this.update({ preferenceMessage: "ws.updates.preferencesUnread" });
    }
  }
  async wake() { if (this.allowed() && this.value.preferences.autoCheck && this.now() >= this.nextCheck) await this.check(false); }
  private persist(patch: Partial<UpdatePreferences>) {
    const owner = this.lifecycle;
    const preferences = { ...this.value.preferences, ...patch };
    this.update({ preferences, preferenceMessage: "" });
    this.preferenceQueue = this.preferenceQueue.catch(() => {}).then(() => {
      if (this.current(owner)) return this.deps.save(preferences, patch);
    });
    return this.preferenceQueue.catch(() => {
      if (this.current(owner)) this.update({ preferenceMessage: "ws.updates.preferencesUnknown" });
    });
  }
  async setAutoCheck(value: boolean) {
    if (!this.allowed()) return;
    this.nextCheck = value ? this.now() + 30000 : Infinity;
    await this.persist({ autoCheck: value });
  }
  async check(manual = true) {
    if (!this.allowed()) return;
    if (this.operation === "check") {
      if (manual) {
        this.manualCheck = true;
        this.noticeDismissed = false;
        this.update({ notice: true });
      }
      return;
    }
    if (this.operation || this.value.phase === "ready" || this.value.phase === "downloading") return;
    const owner = this.lifecycle;
    this.operation = "check";
    this.manualCheck = manual;
    this.noticeDismissed = false;
    const previous = this.handle;
    this.handle = null;
    this.update({ phase: "checking", message: "", failure: null, notice: manual || this.value.notice, version: "", notes: "" });
    let patch: Partial<UpdateView>;
    try {
      await previous?.close().catch(() => {});
      if (!this.current(owner)) return;
      const handle = await this.deps.check();
      if (!this.current(owner)) { await handle?.close().catch(() => {}); return; }
      if (handle && !validVersion(handle.version)) {
        await handle.close().catch(() => {});
        throw new Error("Invalid Hara update version");
      }
      this.handle = handle;
      const checkedAt = this.now();
      const notice = !this.noticeDismissed && (this.value.notice || Boolean(handle &&
        (this.manualCheck || shouldNotify(handle.version, this.value.preferences, checkedAt))));
      patch = { phase: handle ? "available" : "latest", version: handle?.version ?? "",
        notes: (handle?.body ?? "").slice(0, 4000), checkedAt, notice };
    } catch (error) {
      patch = { phase: "error", notice: !this.noticeDismissed, message: this.deps.error(error),
        failure: this.manualCheck ? "check" : "automatic" };
    } finally {
      if (owner === this.lifecycle) this.operation = null;
    }
    if (!this.current(owner)) return;
    const lastChecked = this.now();
    this.nextCheck = lastChecked + UPDATE_INTERVAL;
    this.update(patch);
    await this.persist({ lastChecked });
  }
  async later() { if (!this.allowed() || !this.value.version) return; this.update({ notice: false }); await this.persist({ snooze: { version: this.value.version, until: this.now() + 86400000 } }); }
  async skip() { if (!this.allowed() || !this.value.version || this.value.phase !== "available") return; this.update({ notice: false }); await this.persist({ skippedVersion: this.value.version }); }
  async download() {
    if (!this.allowed() || this.operation || this.value.phase !== "available" || !this.handle) return;
    const owner = this.lifecycle, handle = this.handle;
    this.operation = "download";
    this.noticeDismissed = false;
    this.update({ phase: "downloading", downloaded: 0, total: null, notice: this.value.notice, message: "", failure: null });
    try {
      const activity = await this.deps.activity();
      if (!this.current(owner)) return;
      if (activity.running) this.update({ message: "ws.updates.downloadBusy" });
      await handle.download(event => {
        if (!this.current(owner)) return;
        if (event.event === "Started") this.update({ total: event.data.contentLength ?? null });
        if (event.event === "Progress") this.update({ downloaded: this.value.downloaded + (event.data.chunkLength ?? 0) });
      });
      // download() resolves only after the native minisign verifier succeeds. Finished events alone
      // are not signature evidence and never enable installation.
      if (this.current(owner)) this.update({ phase: "ready", notice: !this.noticeDismissed });
    } catch (error) {
      if (this.current(owner)) this.update({ phase: "error", failure: "download", message: this.deps.error(error, "download"), notice: !this.noticeDismissed });
    } finally { if (owner === this.lifecycle) this.operation = null; }
  }
  async restart() {
    if (!this.allowed() || this.operation || this.value.phase !== "ready" || !this.handle) return;
    const owner = this.lifecycle, handle = this.handle;
    this.operation = "restart";
    let lease: UpdateLease | undefined;
    this.update({ installing: true, message: "" });
    try {
      const { running } = await this.deps.activity();
      if (!this.current(owner)) return;
      if (running) { this.update({ message: "ws.updates.restartBusy" }); return; }
      // Host refuses new work between this atomic idle check and install/restart.
      lease = await this.deps.prepare();
      if (!this.current(owner)) return;
      if (lease.isCurrent?.() === false) {
        this.update({ message: "ws.updates.restartUnknown" });
        return;
      }
      await handle.install();
      if (!this.current(owner)) return;
      if (lease.isCurrent?.() === false) this.update({ message: "ws.updates.restartUnknown" });
      else await this.deps.restart();
    } catch {
      if (this.current(owner)) this.update({ message: "ws.updates.restartUnknown" });
    } finally {
      if (lease) await lease.release().catch(() => {});
      if (owner === this.lifecycle) {
        this.operation = null;
        this.update({ installing: false });
      }
    }
  }
  hideNotice() { this.noticeDismissed = true; this.update({ notice: false }); }
  dispose() {
    this.disposed = true;
    this.lifecycle++;
    this.operation = null;
    this.nextCheck = Infinity;
    clearTimeout(this.first);
    clearInterval(this.timer);
    const handle = this.handle;
    this.handle = null;
    this.value = { ...this.value, phase: "idle", version: "", notes: "", downloaded: 0, total: null,
      checkedAt: null, failure: null, message: "", preferenceMessage: "", notice: false, installing: false };
    void handle?.close().catch(() => {});
  }
}
