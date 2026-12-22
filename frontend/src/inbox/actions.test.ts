import { describe, expect, it } from 'vitest';

import type { Promotion } from '../api/contracts';
import { fixtureAgents, fixtureItem } from '../test/fixtures';
import { getInboxItems } from './actions';

describe('Inbox actions', () => {
  it('collects actionable items from visible agents', () => {
    const items = getInboxItems(fixtureAgents.filter((agent) => agent.data.project === 'Project Alpha'));
    expect(items.map((item) => item.kind)).toEqual(['approval', 'decision', 'review']);
    expect(items.every((item) => item.agent.data.project === 'Project Alpha')).toBe(true);
  });

  it('asks about what waits for the user, and about nothing else', () => {
    const agents = fixtureAgents.slice(0, 2).map((agent) => ({ ...agent, data: { ...agent.data, actions: [] } }));
    const items = getInboxItems(agents, [
      { ...fixtureItem, id: 'ready', kind: 'review', recipientId: null },
      fixtureItem,
      { ...fixtureItem, id: 'review', kind: 'review' },
      { ...fixtureItem, id: 'stuck', kind: 'blocker', recipientId: null },
      { ...fixtureItem, id: 'waits', kind: 'blocker', recipientId: null, requestedBy: 'system', chainId: 'chain-1' },
      { ...fixtureItem, id: 'sent', status: 'pending' },
    ]);
    expect(items.map(({ id, kind, title }) => [id, kind, title])).toEqual([
      ['stuck', 'blocker', 'Campaign engineer is blocked'],
      ['waits', 'blocker', 'Campaign engineer waits for work that may not come'],
      ['item-1', 'handoff', 'Campaign engineer wants to hand off its work to Independent reviewer'],
      ['review', 'handoff', 'Campaign engineer wants Independent reviewer to review its work'],
      ['ready', 'review', 'Campaign engineer asks for your review'],
    ]);
  });

  it('asks for the approval of a promotion until it is decided', () => {
    const agent = { ...fixtureAgents[0], data: { ...fixtureAgents[0].data, actions: [] } };
    const promotion: Promotion = { id: 'promotion-1', projectId: agent.data.project, agentId: agent.id, repositoryId: 'repository-1', transitionId: 'transition-1', sourceBranch: 'staging', targetBranch: 'main', requiresApproval: true, requestedBy: 'agent', summary: '', status: 'awaiting_approval', note: '', pullRequest: null, createdAt: '2026-12-16T10:00:00Z', updatedAt: '2026-12-16T10:00:00Z' };
    expect(getInboxItems([agent], [], [promotion])).toEqual([expect.objectContaining({
      id: 'promotion-promotion-1',
      kind: 'approval',
      title: `${agent.data.name} wants to promote staging to main`,
      summary: 'Review what it moves in the Promotions tab, and approve it to open its pull request.',
    })]);
    expect(getInboxItems([agent], [], [{ ...promotion, requestedBy: 'user', summary: 'Ready.' }])[0]).toMatchObject({ title: 'Promote staging to main', summary: 'Ready.' });
    expect(getInboxItems([agent], [], [{ ...promotion, status: 'opened' }])).toEqual([]);
    expect(getInboxItems([agent], [], [{ ...promotion, agentId: 'another' }])).toEqual([]);
  });

  it('lists a failed session with its reason until another session starts', () => {
    const failed = {
      ...fixtureAgents[1],
      data: {
        ...fixtureAgents[1].data,
        status: 'Blocked' as const,
        sessionId: 'session-1',
        sessionStatus: 'failed' as const,
        lastFailure: { sessionId: 'session-1', message: 'Not signed in.', occurredAt: '2026-01-01T00:00:00.000Z' },
      },
    };

    expect(getInboxItems([failed])).toEqual([expect.objectContaining({ kind: 'error', summary: 'Not signed in.' })]);
    expect(getInboxItems([{ ...failed, data: { ...failed.data, sessionId: 'session-2', sessionStatus: 'running' } }])).toEqual([]);
  });

  it('says that a session that can continue stopped with an error, when it has one', () => {
    const data = { ...fixtureAgents[0].data, actions: [], sessionId: 'session-1', sessionStatus: 'disconnected' as const };
    const lastFailure = { sessionId: 'session-1', message: 'Overloaded', occurredAt: '2026-01-01T00:00:00.000Z' };

    expect(getInboxItems([{ ...fixtureAgents[0], data: { ...data, lastFailure } }])[0]).toMatchObject({ title: `${data.name} stopped with an error`, summary: 'Overloaded' });
    expect(getInboxItems([{ ...fixtureAgents[0], data }])[0].title).toBe(`${data.name} lost its connection`);
  });

  it('gives each failure of the same session its own item, so that it sounds again', () => {
    const itemId = (occurredAt: string) => getInboxItems([{
      ...fixtureAgents[0],
      data: { ...fixtureAgents[0].data, actions: [], sessionId: 'session-1', sessionStatus: 'disconnected', lastFailure: { sessionId: 'session-1', message: 'Overloaded', occurredAt } },
    }])[0].id;

    expect(itemId('2026-01-01T00:05:00.000Z')).not.toBe(itemId('2026-01-01T00:00:00.000Z'));
    expect(itemId('2026-01-01T00:00:00.000Z')).toBe(itemId('2026-01-01T00:00:00.000Z'));
  });

  it('does not show the reason of an older session', () => {
    const agent = {
      ...fixtureAgents[1],
      data: {
        ...fixtureAgents[1].data,
        sessionId: 'session-2',
        sessionStatus: 'failed' as const,
        lastFailure: { sessionId: 'session-1', message: 'Old reason', occurredAt: '2026-01-01T00:00:00.000Z' },
      },
    };

    expect(getInboxItems([agent])[0].summary).not.toBe('Old reason');
  });

  it('explains what to do when the failure has no message', () => {
    const agent = {
      ...fixtureAgents[1],
      data: {
        ...fixtureAgents[1].data,
        sessionId: 'session-1',
        sessionStatus: 'failed' as const,
        lastFailure: { sessionId: 'session-1', message: '', occurredAt: '2026-01-01T00:00:00.000Z' },
      },
    };

    expect(getInboxItems([agent])[0].summary).toBe('Open the agent to see what happened.');
  });

  it('returns an empty inbox when agents have no actions', () => {
    expect(getInboxItems([{ ...fixtureAgents[0], data: { ...fixtureAgents[0].data, actions: [] } }])).toEqual([]);
  });
});
