import type { WorkspaceDevView } from "./workspace-dev-state.ts";
import type { WorkspaceRuntimePlatform } from "./runtime-platform.ts";

export interface MainPermissionUpgradeTarget {
  workspaceId: string;
  resourceGeneration: string;
  agentId: string;
  configRevision: number;
  agentEpoch: number;
}

export function mainPermissionUpgrade(view: WorkspaceDevView, supported: boolean, platform: WorkspaceRuntimePlatform) {
  const w = view.workspace;
  if (view.directory?.executionMode !== "workspace" || !supported || platform.writeProtection !== "seatbelt"
    || !platform.permissionTiers.includes("full-protected") || !w || w.workspaceId !== view.workspaceId
    || w.selectedAgentId !== view.agentId) return null;
  const agent = w.agents.find(row => row.agentId === w.selectedAgentId);
  if (!agent || agent.kind !== "main" || agent.state !== "active" || agent.permissionTier !== "controlled"
    || !agent.configRevision || !agent.agentEpoch || agent.permissionTierUnavailable) return null;
  const target: MainPermissionUpgradeTarget = { workspaceId: w.workspaceId, resourceGeneration: w.resourceGeneration,
    agentId: agent.agentId, configRevision: agent.configRevision, agentEpoch: agent.agentEpoch };
  const disabled = view.loading || view.sending || view.pendingUnknown || view.runtimeChanging
    || ["running", "draining"].includes(w.conversation.state) || Boolean(w.conversation.pendingQuestion)
    || Boolean(w.conversation.pendingInteractions?.length) || w.approvals.some(row => row.agentId === agent.agentId && (!row.status || row.status === "pending"));
  return { target, disabled, agent };
}

export function sameMainPermissionUpgrade(a: MainPermissionUpgradeTarget, b: MainPermissionUpgradeTarget) {
  return a.workspaceId === b.workspaceId && a.resourceGeneration === b.resourceGeneration && a.agentId === b.agentId
    && a.configRevision === b.configRevision && a.agentEpoch === b.agentEpoch;
}
