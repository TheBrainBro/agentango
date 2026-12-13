import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import type { RuntimeEvent } from './contract';
import { applyRuntimeEvent } from './projection';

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

    expect(agent?.data.status).toBe('Needs attention');
    expect(agent?.data.actions).toContainEqual(expect.objectContaining({ id: 'approval-1', kind: 'approval' }));
  });

  it('shows an approval once when its event arrives again', () => {
    const requested: RuntimeEvent = { ...base, type: 'approval.requested', approvalId: 'approval-1', title: 'Approval required', summary: 'Approve command' };
    const agents = [requested, requested].reduce(applyRuntimeEvent, fixtureAgents);
    const actions = agents.find((candidate) => candidate.id === base.agentId)?.data.actions ?? [];

    expect(actions.filter((action) => action.id === 'approval-1')).toHaveLength(1);
  });

  it('drops unanswered approvals when the session ends and keeps the other actions', () => {
    const requested: RuntimeEvent = { ...base, type: 'approval.requested', approvalId: 'approval-1', title: 'Approval required', summary: 'Approve command' };
    const failed: RuntimeEvent = { ...base, eventId: 'event-2', sequence: 2, type: 'session.status_changed', status: 'failed' };
    const agents = [requested, failed].reduce(applyRuntimeEvent, fixtureAgents);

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
});
