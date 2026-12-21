import { render, screen } from '@testing-library/react';
import { Position, ReactFlowProvider, type EdgeProps } from '@xyflow/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { AgentEdge, RelationshipData } from '../types/canvas';
import { RelationshipEdge } from './RelationshipEdge';

// The label goes to a layer of the whole canvas, which this test does not have.
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@xyflow/react')>(),
  EdgeLabelRenderer: ({ children }: { children: ReactNode }) => <foreignObject>{children}</foreignObject>,
}));

const base = { kind: 'review' as const, summary: 'Check it.', artifacts: [], createdAt: '2026-12-14T10:00:00.000Z' };

function renderEdge(data: RelationshipData) {
  const props = {
    id: 'edge-1', source: 'agent-campaign', target: 'agent-review', sourceX: 0, sourceY: 0, targetX: 300, targetY: 0,
    sourcePosition: Position.Right, targetPosition: Position.Left, data, selected: false, animated: false,
  } as unknown as EdgeProps<AgentEdge>;
  return render(<ReactFlowProvider><svg><RelationshipEdge {...props} /></svg></ReactFlowProvider>);
}

describe('RelationshipEdge', () => {
  it('marks a relationship that lasts, and not what was sent once', () => {
    const { container, unmount } = renderEdge({ ...base, relationshipId: 'relationship-1', paused: false });
    expect(container.querySelector('.relationship-path')).toHaveClass('lasting');
    expect(container.querySelector('.relationship-path')).not.toHaveClass('paused');
    unmount();

    const once = renderEdge({ ...base, itemId: 'item-1' });
    expect(once.container.querySelector('.relationship-path')).not.toHaveClass('lasting');
  });

  it('marks a paused relationship that lasts', () => {
    const { container } = renderEdge({ ...base, relationshipId: 'relationship-1', paused: true });
    expect(container.querySelector('.relationship-path')).toHaveClass('lasting', 'paused');
  });

  it('says in the label whether it repeats or is paused', () => {
    const { unmount } = renderEdge({ ...base, relationshipId: 'relationship-1', paused: false });
    expect(screen.queryByTestId('relationship-lasting')).toBeInTheDocument();
    unmount();
    renderEdge({ ...base, relationshipId: 'relationship-1', paused: true });
    expect(screen.queryByTestId('relationship-paused')).toBeInTheDocument();
    expect(screen.queryByTestId('relationship-lasting')).not.toBeInTheDocument();
  });

  it('says the round of a cycle, and if it stopped', () => {
    const { container } = renderEdge({ ...base, relationshipId: 'relationship-1', cycle: { round: 2, maxRounds: 3, status: 'stopped' } });
    expect(screen.getByText('2/3')).toBeInTheDocument();
    expect(container.querySelector('.relationship-path')).toHaveClass('cycle-stopped');
    expect(screen.queryByTestId('relationship-lasting')).not.toBeInTheDocument();
  });

  it('says that an arrow after a cycle waits for the work to be right', () => {
    renderEdge({ ...base, relationshipId: 'relationship-1', whenRight: true });
    expect(screen.getByText('when right')).toBeInTheDocument();
  });
});
