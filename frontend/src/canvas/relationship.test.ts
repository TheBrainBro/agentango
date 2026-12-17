import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents, fixtureEdges } from '../test/fixtures';
import {
  createRelationshipEdge,
  describeRelationship,
  relationshipIsAnimated,
  validateRelationship,
} from './relationship';

const connection = { source: 'agent-campaign', target: 'agent-review', sourceHandle: null, targetHandle: null };

describe('agent relationships', () => {
  it('creates a typed relationship with trimmed artifacts', () => {
    vi.setSystemTime(new Date('2026-12-12T12:00:00Z'));
    const edge = createRelationshipEdge(connection, { kind: 'message', summary: '  Check the plan  ', artifacts: 'plan.md, diff.txt, ', repeat: false }, 'edge-new');
    expect(edge).toMatchObject({ id: 'edge-new', type: 'relationship', label: 'Message', animated: true, data: { kind: 'message', summary: 'Check the plan', artifacts: ['plan.md', 'diff.txt'] } });
    vi.useRealTimers();
  });

  it('rejects self, cross-project and duplicate relationships', () => {
    expect(validateRelationship({ ...connection, target: connection.source }, 'message', fixtureAgents, [])).toBe('same-agent');
    expect(validateRelationship({ ...connection, target: 'agent-docs' }, 'message', fixtureAgents, [])).toBe('cross-project');
    expect(validateRelationship(connection, 'review', fixtureAgents, fixtureEdges)).toBe('duplicate');
  });

  it('keeps dependencies static and animates handoffs', () => {
    expect(relationshipIsAnimated('dependency')).toBe(false);
    expect(relationshipIsAnimated('handoff')).toBe(true);
  });

  it('makes the target of a dependency the one that waits', () => {
    expect(describeRelationship('dependency', 'Developer', 'Documenter')).toBe('Documenter waits until Developer finishes.');
  });
});
