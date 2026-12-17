import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureItem } from '../test/fixtures';
import type { Relationship } from '../types/coordination';
import { HandoffTab } from './HandoffTab';

const agents = new Map([['agent-campaign', { name: 'Campaign engineer', busy: false }], ['agent-review', { name: 'Independent reviewer', busy: false }]]);

describe('Handoff tab', () => {
  it('shows what an agent wants to send, and lets the user decide', () => {
    const onItemAction = vi.fn();
    render(<HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={vi.fn()} items={[fixtureItem]} relationships={[]} agents={agents} onItemAction={onItemAction} />);
    expect(screen.getByText('The API is ready. Build the page.')).toBeInTheDocument();
    expect(screen.getByText(/feat\/orders/)).toBeInTheDocument();
    expect(screen.getByText(/2 files were not committed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(onItemAction).toHaveBeenCalledWith('item-1', 'approve');
  });

  it('does not say that an agent is busy when it stopped with an error', () => {
    const show = (busy: boolean) => <HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={vi.fn()} items={[{ ...fixtureItem, status: 'pending' }]} relationships={[]} agents={new Map([...agents, ['agent-review', { name: 'Independent reviewer', busy }]])} onItemAction={vi.fn()} />;
    const { rerender } = render(show(true));
    expect(screen.getByText('Waiting until Independent reviewer is free')).toBeInTheDocument();
    rerender(show(false));
    expect(screen.getByText('Independent reviewer has not started it yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start now' })).toBeInTheDocument();
  });

  it('starts a new conversation for each task when the user turns it on', () => {
    const onTaskConversationsChange = vi.fn();
    const review: Relationship = { id: 'relationship-1', projectId: 'project-1', kind: 'review', sourceId: 'agent-review', targetId: 'agent-campaign', instructions: '', paused: false, createdAt: '2026-12-17T10:00:00Z' };
    render(<HandoffTab agentId="agent-campaign" newConversationPerTask={false} onTaskConversationsChange={onTaskConversationsChange} items={[]} relationships={[review]} agents={agents} onItemAction={vi.fn()} />);
    const toggle = screen.getByRole('checkbox', { name: /new conversation for each task/i });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/without the context of earlier ones/i);
    fireEvent.click(toggle);
    expect(onTaskConversationsChange).toHaveBeenCalledWith(true);
  });

  it('only offers it to an agent that receives tasks, or has it on', () => {
    const sends: Relationship = { id: 'relationship-1', projectId: 'project-1', kind: 'review', sourceId: 'agent-campaign', targetId: 'agent-review', instructions: '', paused: false, createdAt: '2026-12-17T10:00:00Z' };
    const show = (newConversationPerTask: boolean) => <HandoffTab agentId="agent-campaign" newConversationPerTask={newConversationPerTask} onTaskConversationsChange={vi.fn()} items={[]} relationships={[sends]} agents={agents} onItemAction={vi.fn()} />;
    const { rerender } = render(show(false));
    expect(screen.queryByRole('checkbox', { name: /new conversation for each task/i })).toBeNull();

    rerender(show(true));
    expect(screen.getByRole('checkbox', { name: /new conversation for each task/i })).toBeChecked();
  });
});
