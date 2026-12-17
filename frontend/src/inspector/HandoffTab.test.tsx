import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureItem } from '../test/fixtures';
import type { Relationship } from '../types/coordination';
import { HandoffTab } from './HandoffTab';

const agents = new Map([['agent-campaign', { name: 'Campaign engineer', busy: false }], ['agent-review', { name: 'Independent reviewer', busy: false }]]);

describe('Handoff tab', () => {
  it('shows what an agent wants to send, and lets the user decide', () => {
    const onItemAction = vi.fn();
    render(<HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={vi.fn()} items={[fixtureItem]} claims={[]} relationships={[]} agents={agents} onItemAction={onItemAction} onReleaseClaim={vi.fn()} onClaimIssue={vi.fn()} />);
    expect(screen.getByText('The API is ready. Build the page.')).toBeInTheDocument();
    expect(screen.getByText(/feat\/orders/)).toBeInTheDocument();
    expect(screen.getByText(/2 files were not committed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(onItemAction).toHaveBeenCalledWith('item-1', 'approve');
  });

  it('does not say that an agent is busy when it stopped with an error', () => {
    const show = (busy: boolean) => <HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={vi.fn()} items={[{ ...fixtureItem, status: 'pending' }]} claims={[]} relationships={[]} agents={new Map([...agents, ['agent-review', { name: 'Independent reviewer', busy }]])} onItemAction={vi.fn()} onReleaseClaim={vi.fn()} onClaimIssue={vi.fn()} />;
    const { rerender } = render(show(true));
    expect(screen.getByText('Waiting until Independent reviewer is free')).toBeInTheDocument();
    rerender(show(false));
    expect(screen.getByText('Independent reviewer has not started it yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start now' })).toBeInTheDocument();
  });

  it('releases an issue of this agent only', () => {
    const onReleaseClaim = vi.fn();
    const claim = { id: 'claim-1', projectId: 'Project Alpha', agentId: 'agent-campaign', issue: 23, title: '', url: '', claimedAt: fixtureItem.createdAt };
    render(<HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={vi.fn()} items={[]} claims={[claim, { ...claim, id: 'claim-2', agentId: 'agent-review', issue: 24 }]} relationships={[]} agents={agents} onItemAction={vi.fn()} onReleaseClaim={onReleaseClaim} onClaimIssue={vi.fn()} />);
    expect(screen.queryByText('#24')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release #23' }));
    expect(onReleaseClaim).toHaveBeenCalledWith('claim-1');
  });

  it('shows the title of a claimed issue with its link', () => {
    const claim = { id: 'claim-1', projectId: 'Project Alpha', agentId: 'agent-campaign', issue: 23, title: 'Checkout fails', url: 'https://github.com/acme/shop/issues/23', claimedAt: fixtureItem.createdAt };
    render(<HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={vi.fn()} items={[]} claims={[claim]} relationships={[]} agents={agents} onItemAction={vi.fn()} onReleaseClaim={vi.fn()} onClaimIssue={vi.fn()} />);
    expect(screen.getByRole('link', { name: /#23\s*Checkout fails/ })).toHaveAttribute('href', 'https://github.com/acme/shop/issues/23');
  });

  it('claims an issue for this agent and shows what GitHub could not confirm', async () => {
    const onClaimIssue = vi.fn().mockResolvedValueOnce('#7 is closed on GitHub.').mockRejectedValueOnce(new Error('acme/shop has no issue #8.'));
    render(<HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={vi.fn()} items={[]} claims={[]} relationships={[]} agents={agents} onItemAction={vi.fn()} onReleaseClaim={vi.fn()} onClaimIssue={onClaimIssue} />);
    const input = screen.getByLabelText('Issue number');
    const claim = screen.getByRole('button', { name: 'Claim' });
    expect(claim).toBeDisabled();
    fireEvent.change(input, { target: { value: '7' } });
    fireEvent.click(claim);
    expect(onClaimIssue).toHaveBeenCalledWith('agent-campaign', 7);
    expect(await screen.findByRole('status')).toHaveTextContent('#7 is closed on GitHub.');
    expect(input).toHaveValue(null);
    fireEvent.change(input, { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Claim' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('acme/shop has no issue #8.');
    expect(input).toHaveValue(8);
  });

  it('starts a new conversation for each task when the user turns it on', () => {
    const onTaskConversationsChange = vi.fn();
    const review: Relationship = { id: 'relationship-1', projectId: 'project-1', kind: 'review', sourceId: 'agent-review', targetId: 'agent-campaign', instructions: '', paused: false, createdAt: '2026-12-17T10:00:00Z' };
    render(<HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={onTaskConversationsChange} items={[]} claims={[]} relationships={[review]} agents={agents} onItemAction={vi.fn()} onReleaseClaim={vi.fn()} onClaimIssue={vi.fn()} />);
    const toggle = screen.getByRole('checkbox', { name: /new conversation for each task/i });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/without the context of earlier ones/i);
    fireEvent.click(toggle);
    expect(onTaskConversationsChange).toHaveBeenCalledWith(true);
  });

  it('only offers it to an agent that receives tasks, or has it on', () => {
    const sends: Relationship = { id: 'relationship-1', projectId: 'project-1', kind: 'review', sourceId: 'agent-campaign', targetId: 'agent-review', instructions: '', paused: false, createdAt: '2026-12-17T10:00:00Z' };
    const show = (newConversationPerTask: boolean) => <HandoffTab agentId="agent-campaign" newConversationPerTask={newConversationPerTask} onTaskConversationsChange={vi.fn()} items={[]} claims={[]} relationships={[sends]} agents={agents} onItemAction={vi.fn()} onReleaseClaim={vi.fn()} onClaimIssue={vi.fn()} />;
    const { rerender } = render(show(false));
    expect(screen.queryByRole('checkbox', { name: /new conversation for each task/i })).toBeNull();

    rerender(show(true));
    expect(screen.getByRole('checkbox', { name: /new conversation for each task/i })).toBeChecked();
  });
});
