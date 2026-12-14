import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ApiConversation } from '../api/contracts';
import type { RuntimeEvent } from '../runtime/contract';
import { fixtureAgents } from '../test/fixtures';
import type { AgentData } from '../types/canvas';
import { ConversationHistory } from './ConversationHistory';

const [fixture] = fixtureAgents;

function conversation(id: string, fields: Partial<ApiConversation> = {}): ApiConversation {
  return { id, projectId: fixture.data.project, agentId: fixture.id, provider: 'Claude Code', status: 'cancelled', origin: 'live', providerSessionId: `provider-${id}`, startedAt: '2026-12-10T10:00:00Z', lastEventAt: '2026-12-10T11:00:00Z', firstMessage: `Task ${id}`, ...fields };
}

const events: RuntimeEvent[] = [
  { schemaVersion: 1, eventId: 'event-1', sequence: 1, projectSequence: 1, occurredAt: '2026-12-10T10:00:00Z', projectId: fixture.data.project, agentId: fixture.id, sessionId: 'old', origin: 'live', type: 'message.created', role: 'user', content: 'Task old', commandId: '1' },
  { schemaVersion: 1, eventId: 'event-2', sequence: 2, projectSequence: 2, occurredAt: '2026-12-10T10:00:00Z', projectId: fixture.data.project, agentId: fixture.id, sessionId: 'old', origin: 'live', type: 'message.created', role: 'assistant', content: 'It is done', commandId: '' },
  { schemaVersion: 1, eventId: 'event-3', sequence: 3, projectSequence: 3, occurredAt: '2026-12-10T11:00:00Z', projectId: fixture.data.project, agentId: fixture.id, sessionId: 'old', origin: 'live', type: 'session.status_changed', status: 'cancelled' },
];

function renderHistory(conversations: ApiConversation[], data: Partial<AgentData> = {}, onContinue = vi.fn(async () => {})) {
  const onClose = vi.fn();
  const agent = { ...fixture, data: { ...fixture.data, status: 'Idle' as const, sessionId: 'current', sessionStatus: 'waiting_for_input' as const, ...data } };
  render(<ConversationHistory agent={agent} api={{ conversations: async () => conversations, sessionEvents: async () => events }} onContinue={onContinue} onClose={onClose} />);
  return { onClose, onContinue };
}

describe('conversation history', () => {
  it('lists the previous conversations, the most recent first', async () => {
    renderHistory([
      conversation('current'),
      conversation('old'),
      conversation('recent', { lastEventAt: '2026-12-12T11:00:00Z' }),
      conversation('never-started', { firstMessage: '' }),
    ]);

    await screen.findByText('Task old');
    expect(screen.getAllByRole('listitem').map((item) => item.querySelector('span')?.textContent)).toEqual(['Task recent', 'Task old']);
  });

  it('includes the last conversation once it is closed', async () => {
    renderHistory([conversation('current')], { sessionStatus: 'cancelled' });

    expect(await screen.findByText('Task current')).toBeInTheDocument();
  });

  it('shows a conversation completely and continues it', async () => {
    const { onClose, onContinue } = renderHistory([conversation('old')]);
    fireEvent.click(await screen.findByRole('button', { name: /Task old/ }));

    expect(await screen.findByText('It is done')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onContinue).toHaveBeenCalledWith('old');
  });

  it('stays open and says why a conversation could not continue', async () => {
    const { onClose } = renderHistory([conversation('old')], {}, vi.fn(async () => { throw new Error('This session cannot be resumed.'); }));
    fireEvent.click(await screen.findByRole('button', { name: /Task old/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This session cannot be resumed.');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('cannot continue another conversation while the agent works, or one that the provider does not know', async () => {
    renderHistory([conversation('old'), conversation('simulated', { origin: 'simulated' })], { status: 'Working', sessionStatus: 'running' });
    fireEvent.click(await screen.findByRole('button', { name: /Task old/ }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: /Task simulated/ }));
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });
});
