import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { getInboxItems } from './actions';

describe('Inbox actions', () => {
  it('collects actionable items from visible agents', () => {
    const items = getInboxItems(fixtureAgents.filter((agent) => agent.data.project === 'Project Alpha'));
    expect(items.map((item) => item.kind)).toEqual(['approval', 'decision', 'review']);
    expect(items.every((item) => item.agent.data.project === 'Project Alpha')).toBe(true);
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
