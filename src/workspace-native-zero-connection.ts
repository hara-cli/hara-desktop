export const WORKSPACE_NATIVE_ZERO_CONNECTION_CAPABILITY = "workspace.native-zero-connection.v1";

// Closed list: only known native CLI transports own their login. Pi, legacy Hara and
// unknown/malformed future IDs keep the existing Workspace connection prerequisite.
const NATIVE_CLI_IDS = new Set(["agy", "claude", "codex", "opencode", "gemini", "kimi", "copilot", "cursor", "grok"]);

export function agentRequiresWorkspaceConnection(agent?: { runtime?: { id?: unknown } } | null): boolean {
  const id = agent?.runtime?.id;
  return typeof id !== "string" || !NATIVE_CLI_IDS.has(id);
}

export function canUseWorkspaceAgent(agent: { runtime?: { id?: unknown } } | null | undefined,
  hasConnection: boolean, nativeZeroConnection: boolean): boolean {
  return Boolean(agent && (hasConnection || (nativeZeroConnection && !agentRequiresWorkspaceConnection(agent))));
}
