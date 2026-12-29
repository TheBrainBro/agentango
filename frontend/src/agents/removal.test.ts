import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import type { AgentEdge } from '../types/canvas';
import type { CoordinationItem, Relationship } from '../types/coordination';
import { agentRemains, putBack, removedAgent } from './removal';

const [kept, removed] = fixtureAgents;
const edge = { id: 'edge-1', source: kept.id, target: removed.id } as AgentEdge;
const other = { id: 'edge-2', source: kept.id, target: 'agent-x' } as AgentEdge;
const item = { id: 'item-1', senderId: removed.id, recipientId: kept.id } as CoordinationItem;
const relationship = { id: 'relationship-1', sourceId: kept.id, targetId: removed.id } as Relationship;

describe('an agent that leaves the canvas before the backend confirms it', () => {
  it('keeps everything that leaves with it', () => {
    const taken = removedAgent(removed.id, { nodes: fixtureAgents, edges: [edge, other], items: [item], relationships: [relationship] });
    expect(taken).toEqual({ node: removed, edges: [edge], items: [item], relationships: [relationship] });
    expect(removedAgent('missing', { nodes: fixtureAgents, edges: [], items: [], relationships: [] })).toBeNull();
  });

  it('comes back without repeating what an event already brought back', () => {
    expect(putBack([kept], [removed])).toEqual([kept, removed]);
    const current = [kept, removed];
    expect(putBack(current, [removed])).toBe(current);
  });

  it('comes back after a lost answer only if the backend still has it', () => {
    const agent = { id: removed.id, status: 'idle' } as const;
    expect(agentRemains({ agents: [agent] as never }, removed.id)).toBe(true);
    expect(agentRemains({ agents: [{ ...agent, status: 'archived' }] as never }, removed.id)).toBe(false);
    expect(agentRemains({ agents: [] }, removed.id)).toBe(false);
  });
});
