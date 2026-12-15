import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureItem } from '../test/fixtures';
import { HandoffTab } from './HandoffTab';

const agents = new Map([['agent-campaign', { name: 'Campaign engineer', busy: false }], ['agent-review', { name: 'Independent reviewer', busy: false }]]);

describe('Handoff tab', () => {
  it('shows what an agent wants to send, and lets the user decide', () => {
    const onItemAction = vi.fn();
    render(<HandoffTab agentId="agent-campaign" items={[fixtureItem]} claims={[]} agents={agents} onItemAction={onItemAction} onReleaseClaim={vi.fn()} />);
    expect(screen.getByText('The API is ready. Build the page.')).toBeInTheDocument();
    expect(screen.getByText(/feat\/orders/)).toBeInTheDocument();
    expect(screen.getByText(/2 files were not committed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(onItemAction).toHaveBeenCalledWith('item-1', 'approve');
  });

  it('does not say that an agent is busy when it stopped with an error', () => {
    const show = (busy: boolean) => <HandoffTab agentId="agent-campaign" items={[{ ...fixtureItem, status: 'pending' }]} claims={[]} agents={new Map([...agents, ['agent-review', { name: 'Independent reviewer', busy }]])} onItemAction={vi.fn()} onReleaseClaim={vi.fn()} />;
    const { rerender } = render(show(true));
    expect(screen.getByText('Waiting until Independent reviewer is free')).toBeInTheDocument();
    rerender(show(false));
    expect(screen.getByText('Independent reviewer has not started it yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start now' })).toBeInTheDocument();
  });

  it('releases an issue of this agent only', () => {
    const onReleaseClaim = vi.fn();
    const claim = { id: 'claim-1', projectId: 'Project Alpha', agentId: 'agent-campaign', issue: 23, claimedAt: fixtureItem.createdAt };
    render(<HandoffTab agentId="agent-campaign" items={[]} claims={[claim, { ...claim, id: 'claim-2', agentId: 'agent-review', issue: 24 }]} agents={agents} onItemAction={vi.fn()} onReleaseClaim={onReleaseClaim} />);
    expect(screen.queryByText('#24')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release #23' }));
    expect(onReleaseClaim).toHaveBeenCalledWith('claim-1');
  });
});
