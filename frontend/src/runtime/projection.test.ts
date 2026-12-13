import { describe, expect, it } from 'vitest';

import { getInboxItems } from '../inbox/actions';
import { fixtureAgents } from '../test/fixtures';
import type { RuntimeEvent } from './contract';
import { applyRuntimeEvent, applyStartedSession } from './projection';

const base = {
  schemaVersion: 1 as const,
  eventId: 'event-1',
  sequence: 1,
  projectSequence: 1,
  occurredAt: '2026-01-01T00:00:00.000Z',
  projectId: 'Project Alpha',
  agentId: 'agent-campaign',
  sessionId: 'session-1',
  origin: 'simulated' as const,
};

describe('runtime projections', () => {
  it('derives attention state and inbox approval from events', () => {
    const requested: RuntimeEvent = { ...base, type: 'approval.requested', approvalId: 'approval-1', title: 'Approval required', summary: 'Approve command' };
    const waiting: RuntimeEvent = { ...base, eventId: 'event-2', sequence: 2, type: 'session.status_changed', status: 'waiting_for_approval' };
    const agents = applyRuntimeEvent(applyRuntimeEvent(fixtureAgents, requested), waiting);
    const agent = agents.find((candidate) => candidate.id === base.agentId);

    expect(agent?.data.status).toBe('Blocked');
    expect(agent?.data.actions).toContainEqual(expect.objectContaining({ id: 'approval-1', kind: 'approval' }));
  });

  it('shows an approval once when its event arrives again', () => {
    const requested: RuntimeEvent = { ...base, type: 'approval.requested', approvalId: 'approval-1', title: 'Approval required', summary: 'Approve command' };
    const agents = [requested, requested].reduce(applyRuntimeEvent, fixtureAgents);
    const actions = agents.find((candidate) => candidate.id === base.agentId)?.data.actions ?? [];

    expect(actions.filter((action) => action.id === 'approval-1')).toHaveLength(1);
  });

  it('forgets why a session failed once it works again', () => {
    const failed: RuntimeEvent = { ...base, type: 'session.failed', code: 'provider_failure', message: 'Not signed in.', recoverable: true };
    const status = (eventId: string, sequence: number, value: 'disconnected' | 'starting'): RuntimeEvent => ({ ...base, eventId, sequence, type: 'session.status_changed', status: value });
    const failureAfter = (events: RuntimeEvent[]) => events.reduce(applyRuntimeEvent, fixtureAgents).find((candidate) => candidate.id === base.agentId)?.data.lastFailure;

    const disconnected = [failed, status('event-2', 2, 'disconnected')];
    expect(failureAfter(disconnected)?.message).toBe('Not signed in.');
    expect(failureAfter([...disconnected, status('event-3', 3, 'starting'), status('event-4', 4, 'disconnected')])).toBeUndefined();
  });

  it.each(['failed', 'disconnected', 'waiting_for_input'] as const)('drops unanswered approvals when the session is %s and keeps the other actions', (status) => {
    const requested: RuntimeEvent = { ...base, type: 'approval.requested', approvalId: 'approval-1', title: 'Approval required', summary: 'Approve command' };
    const stopped: RuntimeEvent = { ...base, eventId: 'event-2', sequence: 2, type: 'session.status_changed', status };
    const agents = [requested, stopped].reduce(applyRuntimeEvent, fixtureAgents);

    expect(agents.find((candidate) => candidate.id === base.agentId)?.data.actions?.map((action) => action.id)).toEqual(['review-campaign-engine']);
  });

  it('keeps the reason of a failed session', () => {
    const failed: RuntimeEvent = { ...base, type: 'session.failed', code: 'provider_failure', message: 'Not signed in.', recoverable: true };
    const agent = applyRuntimeEvent(fixtureAgents, failed).find((candidate) => candidate.id === base.agentId);

    expect(agent?.data.lastFailure).toEqual({ sessionId: 'session-1', message: 'Not signed in.', occurredAt: base.occurredAt });
  });

  it('does not project events into another project', () => {
    const event: RuntimeEvent = { ...base, projectId: 'Project Beta', type: 'activity.reported', summary: 'Private event' };
    expect(applyRuntimeEvent(fixtureAgents, event)).toEqual(fixtureAgents);
  });

  it('does not give a new session the failure of the previous one', () => {
    const failed: RuntimeEvent = { ...base, type: 'session.status_changed', status: 'failed' };
    const started: RuntimeEvent = { ...base, eventId: 'event-2', sessionId: 'session-2', type: 'session.started', provider: 'Codex' };
    const agent = [failed, started].reduce(applyRuntimeEvent, fixtureAgents).find((candidate) => candidate.id === base.agentId)!;

    expect(agent.data).toMatchObject({ sessionId: 'session-2', sessionStatus: 'starting', status: 'Working' });
    expect(getInboxItems([agent]).filter((item) => item.kind === 'error')).toEqual([]);
  });

  it('does not hide a session that failed before its start was confirmed', () => {
    const failed: RuntimeEvent = { ...base, type: 'session.status_changed', status: 'failed' };
    const data = applyRuntimeEvent(fixtureAgents, failed).find((candidate) => candidate.id === base.agentId)!.data;

    expect(applyStartedSession(data, { id: 'session-1', status: 'starting' }, 'New task')).toMatchObject({ status: 'Blocked', sessionStatus: 'failed', task: 'New task' });
    expect(applyStartedSession(data, { id: 'session-2', status: 'starting' }, 'New task')).toMatchObject({ status: 'Working', sessionStatus: 'starting', sessionId: 'session-2' });
  });
});
