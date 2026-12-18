import type { ProjectBootstrap } from '../api/contracts';
import { involves } from '../coordination/items';
import type { AgentEdge, AgentNode } from '../types/canvas';
import type { CoordinationItem, Relationship } from '../types/coordination';

/** What leaves the canvas with an agent, kept to bring it back if the backend refuses to remove it. */
export type RemovedAgent = { node: AgentNode; edges: AgentEdge[]; items: CoordinationItem[]; relationships: Relationship[] };

export function removedAgent(agentId: string, state: { nodes: AgentNode[]; edges: AgentEdge[]; items: CoordinationItem[]; relationships: Relationship[] }): RemovedAgent | null {
  const node = state.nodes.find((candidate) => candidate.id === agentId);
  if (!node) return null;
  return {
    node,
    edges: state.edges.filter((edge) => edge.source === agentId || edge.target === agentId),
    items: state.items.filter((item) => involves(item, agentId)),
    relationships: state.relationships.filter((relationship) => relationship.sourceId === agentId || relationship.targetId === agentId),
  };
}

/** Puts back what was taken, without repeating what came back in the meantime. */
export function putBack<T extends { id: string }>(current: T[], taken: T[]): T[] {
  const present = new Set(current.map((entry) => entry.id));
  const missing = taken.filter((entry) => !present.has(entry.id));
  return missing.length ? [...current, ...missing] : current;
}

/** Whether the backend still shows the agent on the canvas, after a request whose answer was lost. */
export function agentRemains(bootstrap: Pick<ProjectBootstrap, 'agents'>, agentId: string): boolean {
  return bootstrap.agents.some((agent) => agent.id === agentId && agent.status !== 'archived');
}
