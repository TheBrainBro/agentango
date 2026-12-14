import { describe, expect, it } from 'vitest';

import { getInboxItems } from '../inbox/actions';
import { fixtureAgents } from '../test/fixtures';
import type { RuntimeEvent } from './contract';
import { isVisibleEntry } from './presentation';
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
  it('gives each result to its call, and ignores the one of a call that was not loaded', () => {
    const tool = { kind: 'command' as const, name: 'Bash', detail: 'ls', description: '' };
    const result = { status: 'failed' as const, output: 'No such file', truncated: false };
    const events: RuntimeEvent[] = [
      { ...base, eventId: 'call-a', type: 'activity.reported', summary: 'Using Bash', tool, callId: 'a' },
      { ...base, eventId: 'call-b', type: 'activity.reported', summary: 'Using Bash', tool, callId: 'b' },
      { ...base, eventId: 'result-a', type: 'tool.completed', callId: 'a', ...result },
      { ...base, eventId: 'result-old', type: 'tool.completed', callId: 'old', ...result },
      { ...base, eventId: 'result-other', sessionId: 'session-2', type: 'tool.completed', callId: 'b', ...result },
    ];
    const entries = events.reduce(applyRuntimeEvent, fixtureAgents).find((agent) => agent.id === base.agentId)?.data.events ?? [];

    expect(entries.find((entry) => entry.id === 'call-a')?.result).toEqual(result);
    expect(entries.find((entry) => entry.id === 'call-b')?.result).toBeUndefined();
    expect(entries.some((entry) => entry.id.startsWith('result'))).toBe(false);
  });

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

  it('lists a question until it is answered and then keeps it in the timeline', () => {
    const question = { question: 'Which base?', header: 'Base', options: [{ label: 'develop', description: '' }, { label: 'main', description: '' }], multiSelect: false, allowOther: true, isSecret: false };
    const requested: RuntimeEvent = { ...base, type: 'question.requested', questionId: 'question-1', questions: [question] };
    const waiting: RuntimeEvent = { ...base, eventId: 'event-2', sequence: 2, type: 'session.status_changed', status: 'waiting_for_approval' };
    const agentOf = (events: RuntimeEvent[]) => events.reduce(applyRuntimeEvent, fixtureAgents).filter((candidate) => candidate.id === base.agentId);
    const pending = agentOf([requested, waiting]);

    expect(pending[0].data.status).toBe('Blocked');
    expect(getInboxItems(pending)[0]).toMatchObject({ id: 'question-1', kind: 'question', title: 'Which base?', summary: 'develop · main' });
    expect(pending[0].data.events.filter(isVisibleEntry).some((entry) => entry.type === 'question')).toBe(false);

    const resolved: RuntimeEvent = { ...base, eventId: 'event-3', sequence: 3, type: 'question.resolved', questionId: 'question-1', resolution: 'answered', answers: [['main']] };
    const [answered] = agentOf([requested, waiting, resolved]);
    expect(answered.data.actions?.some((action) => action.kind === 'question')).toBe(false);
    expect(answered.data.events.filter(isVisibleEntry).at(-1)?.question).toMatchObject({ status: 'answered', answers: [['main']] });

    const stopped: RuntimeEvent = { ...base, eventId: 'event-3', sequence: 3, type: 'session.status_changed', status: 'waiting_for_input' };
    const [cancelled] = agentOf([requested, waiting, stopped]);
    expect(cancelled.data.actions?.some((action) => action.kind === 'question')).toBe(false);
    expect(cancelled.data.events.at(-1)?.question?.status).toBe('cancelled');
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
