export const EXPANDED_RUNTIME_IDS = ["copilot", "cursor", "grok"] as const;
export const HOST_LOGIN_ONLY_RUNTIMES: readonly string[] = ["opencode", "gemini", "kimi", ...EXPANDED_RUNTIME_IDS];
export function manualRuntimeInstallUrl(runtimeId: string): string | null {
  const urls: Record<string, string> = { copilot: "https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli",
    cursor: "https://cursor.com/docs/cli/installation", grok: "https://x.ai/news/grok-build-cli" };
  return Object.prototype.hasOwnProperty.call(urls, runtimeId) ? urls[runtimeId] : null;
}
export function runtimeEffortVisible(runtimeId: string, levels: readonly string[] = []): boolean {
  return !["opencode", "gemini", "kimi"].includes(runtimeId) && (!(EXPANDED_RUNTIME_IDS as readonly string[]).includes(runtimeId) || levels.length > 0);
}

/** Jeff option A applies to these Workspace adapters; isolated runtimes keep their existing mode. */
export function inheritsPersonalExtensions(runtimeId: string): boolean {
  return runtimeId === "kimi" || (EXPANDED_RUNTIME_IDS as readonly string[]).includes(runtimeId);
}

const UNAVAILABLE_REASONS = ["not_installed", "unsafe_file", "legacy_unsupported", "adapter_pending", "detection_failed", "host_login_required"] as const;

export function runtimeUnavailableReasonKey(reason: string | undefined) {
  const known = UNAVAILABLE_REASONS.find(value => value === reason);
  return `ws.rf.reason.${known ?? "unknown"}` as const;
}

/** Old Core can report a candidate as missing even when a path or an incomplete probe is known. */
export function runtimeDiscoveryReason(reason: string | undefined, foundPath: boolean, incomplete: boolean): string | undefined {
  return reason === "not_installed" && (foundPath || incomplete) ? "detection_failed" : reason;
}
