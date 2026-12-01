import type { WorkspaceDevSnapshot } from "./workspace-dev-state.ts";
import { parseProviderOutcome } from "./wait-timing.ts";

export const CONNECTION_PROBE_CAPABILITY = "workspace.connection-probe.v1";

export interface ConnectionProbeScope {
  workspaceId: string;
  resourceGeneration: string;
  selectedAgentId: string;
  connectionId: string;
  revision: number;
  connectionRevision: number;
  credentialGeneration: string;
}

type ProbeOutcome = { kind: "available" }
  | { kind: "model_unavailable"; httpStatus: 400 | 404; retryable: false }
  | NonNullable<ReturnType<typeof parseProviderOutcome>>;

export interface ConnectionProbeResult {
  checkedAt: string;
  outcome: ProbeOutcome;
}

export function connectionProbeScope(snapshot: WorkspaceDevSnapshot | null, id: string): ConnectionProbeScope | null {
  if (!snapshot) return null;
  const catalog = snapshot.connections;
  if (catalog.readOnly || catalog.migrationPending || catalog.unavailable || catalog.recovered) return null;
  const row = catalog.connections.find(connection => connection.id === id);
  if (!row || row.status !== "active" || row.keySaved !== true || row.credentialRequired || row.keyState === "pending"
    || !Number.isSafeInteger(catalog.revision) || catalog.revision < 1
    || typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) || row.revision < 1
    || typeof row.credentialGeneration !== "string" || !row.credentialGeneration) return null;
  return {
    workspaceId: snapshot.workspaceId, resourceGeneration: snapshot.resourceGeneration, selectedAgentId: snapshot.selectedAgentId,
    connectionId: id, revision: catalog.revision, connectionRevision: row.revision, credentialGeneration: row.credentialGeneration,
  };
}

export function connectionProbeKey(scope: ConnectionProbeScope): string {
  return JSON.stringify([scope.workspaceId, scope.resourceGeneration, scope.selectedAgentId, scope.connectionId,
    scope.revision, scope.connectionRevision, scope.credentialGeneration]);
}

export function readConnectionProbe(value: unknown, scope: ConnectionProbeScope): ConnectionProbeResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { connectionId, revision, connectionRevision, credentialGeneration, checkedAt, outcome } = value as Record<string, unknown>;
  if (connectionId !== scope.connectionId || revision !== scope.revision || connectionRevision !== scope.connectionRevision
    || credentialGeneration !== scope.credentialGeneration || typeof checkedAt !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(checkedAt)
    || !Number.isFinite(Date.parse(checkedAt)) || !outcome || typeof outcome !== "object" || Array.isArray(outcome)) return null;
  const canonicalTime = checkedAt.includes(".") ? checkedAt : checkedAt.replace(/Z$/, ".000Z");
  if (new Date(checkedAt).toISOString() !== canonicalTime) return null;
  const { kind, httpStatus, retryable } = outcome as Record<string, unknown>;
  if (kind === "available") return { checkedAt, outcome: { kind } };
  if (kind === "model_unavailable" && (httpStatus === 400 || httpStatus === 404) && retryable === false)
    return { checkedAt, outcome: { kind, httpStatus, retryable } };
  const failure = parseProviderOutcome(outcome);
  return failure ? { checkedAt, outcome: failure } : null;
}
