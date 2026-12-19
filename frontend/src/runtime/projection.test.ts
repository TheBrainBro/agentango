import { describe, expect, it } from 'vitest';

import { getInboxItems } from '../inbox/actions';
import type { AgentData } from '../types/canvas';
import { fixtureAgents } from '../test/fixtures';
import type { RuntimeEvent } from './contract';
import { currentEntries, isVisibleEntry } from './presentation';
import { addSendingMessage, applyHistory, applyReopenedSession, applyRuntimeEvent, applyStartedSession, approvalAction, dropSendingMessage, markApplying, markMessageUnconfirmed, pendingActions, questionAction, removeAction, settleAction, showSessionStatus } from './projection';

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
  it('keeps the last context reading of the conversation, and forgets it in another one', () => {
    const reading = { usedTokens: 50_000, maxTokens: 200_000, percentage: 25 };
    const compacted = { usedTokens: 8_000, maxTokens: 200_000, percentage: 4 };
    const unknown = { usedTokens: null, maxTokens: null, percentage: null };
    const agentData = (events: RuntimeEvent[]) => events.reduce(applyRuntimeEvent, fixtureAgents).find((agent) => agent.id === base.agentId)?.data;

    expect(agentData([
      { ...base, type: 'context.reported', ...reading },
      { ...base, eventId: 'event-2', type: 'context.reported', ...compacted },
    ])?.contextUsage).toEqual(compacted);
    expect(agentData([
      { ...base, type: 'context.reported', ...reading },
      { ...base, eventId: 'event-2', type: 'context.reported', ...unknown },
    ])?.contextUsage).toEqual(unknown);
    expect(agentData([
      { ...base, type: 'context.reported', ...reading },
      { ...base, eventId: 'event-2', sessionId: 'session-2', type: 'session.started', provider: 'Codex' },
    ])?.contextUsage).toBeUndefined();
  });

  it('a conversation opened again brings its last context reading, and a new one has none', () => {
    const data = { ...fixtureAgents[0].data, contextUsage: { usedTokens: 10, maxTokens: 100, percentage: 10 } };
    const reading = { usedTokens: 60, maxTokens: 100, percentage: 60 };

    expect(applyReopenedSession(data, { id: 'old-session', status: 'waiting_for_input', origin: 'live', contextUsage: reading }).contextUsage).toEqual(reading);
    expect(applyReopenedSession(data, { id: 'old-session', status: 'waiting_for_input', origin: 'live', contextUsage: null }).contextUsage).toBeUndefined();
    expect(applyStartedSession(data, { id: 'new-session', status: 'starting' }, 'Task').contextUsage).toBeUndefined();
  });

  it('ignores the events of the coordination between agents, which have no session', () => {
    const coordination = { ...base, sessionId: null, sequence: null, type: 'artifact.published' as const, artifactId: 'artifact-1' };

    expect(applyRuntimeEvent(fixtureAgents, coordination)).toBe(fixtureAgents);
  });

  it('gives each result to its call, and ignores the one of a call that was not loaded', () => {
    const tool = { kind: 'command' as const, name: 'Bash', detail: 'ls', description: '' };
    const result = { status: 'failed' as const, output: 'No such file', truncated: false };
    const events: RuntimeEvent[] = [
      { ...base, eventId: 'call-a', type: 'activity.reported', summary: 'Using Bash', tool, callId: 'a' },
      { ...base, eventId: 'call-b', type: 'activity.reported', summary: 'Using Bash', tool, callId: 'b' },
      { ...base, eventId: 'result-a', type: 'tool.completed', callId: 'a', ...result },
      { ...base, eventId: 'result-old', type: 'tool.completed', callId: 'old', ...result },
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

  it('keeps a cancelled question that is older than the loaded events in the timeline once', () => {
    const question = { question: 'Which base?', header: 'Base', options: [], multiSelect: false, allowOther: true, isSecret: false };
    const requested: RuntimeEvent = { ...base, type: 'question.requested', questionId: 'question-1', questions: [question] };
    const stopped: RuntimeEvent = { ...base, eventId: 'event-2', sequence: 2, type: 'session.status_changed', status: 'waiting_for_input' };
    // Only the card of the pending question came with the page, not its request.
    const agents = fixtureAgents.map((agent) => agent.id === base.agentId
      ? { ...agent, data: { ...agent.data, sessionId: base.sessionId, actions: [...(agent.data.actions ?? []), questionAction({ id: 'question-1', questions: [question] })] } }
      : agent);
    const data = applyRuntimeEvent(agents, stopped).find((candidate) => candidate.id === base.agentId)!.data;
    const questions = (entries: typeof data.events) => entries.filter((entry) => entry.type === 'question');

    expect(data.actions?.some((action) => action.kind === 'question')).toBe(false);
    expect(questions(data.events).map((entry) => entry.question?.status)).toEqual(['cancelled']);
    expect(questions(applyHistory(data, base.sessionId, [requested, stopped]).events).map((entry) => entry.question?.status)).toEqual(['cancelled']);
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

  describe('the current conversation', () => {
    const agentAfter = (...events: RuntimeEvent[]) => events.reduce(applyRuntimeEvent, fixtureAgents).find((candidate) => candidate.id === base.agentId)!.data;
    const message = (sessionId: string, sequence: number, content: string): RuntimeEvent => ({ ...base, eventId: `${sessionId}-${sequence}`, sessionId, sequence, type: 'message.created', role: 'user', content, commandId: '1' });
    const status = (sessionId: string, sequence: number, value: 'cancelled' | 'waiting_for_input'): RuntimeEvent => ({ ...base, eventId: `${sessionId}-${sequence}`, sessionId, sequence, type: 'session.status_changed', status: value });
    const shown = (data: ReturnType<typeof agentAfter>) => currentEntries(data).map((entry) => entry.content);

    it('shows where the images of a message are', () => {
      const withImage = { ...message('session-1', 1, 'Look'), attachments: [{ id: 'image-1', name: 'screen.png', mediaType: 'image/png', size: 3 }] } as RuntimeEvent;

      expect(currentEntries(agentAfter(withImage))[0].attachments).toEqual([{ id: 'image-1', name: 'screen.png', mediaType: 'image/png', size: 3, url: '/api/v1/projects/Project Alpha/attachments/image-1/' }]);
      expect(currentEntries(agentAfter(message('session-1', 1, 'Text')))[0]).not.toHaveProperty('attachments');
    });

    it('says how many images its task has when the first message has no text', () => {
      const image = { id: 'image-1', name: 'image.png', mediaType: 'image/png', size: 3 };
      const onlyImages = { ...message('session-1', 1, ''), attachments: [image, { ...image, id: 'image-2' }] } as RuntimeEvent;

      expect(agentAfter(onlyImages).task).toBe('2 images');
      const loaded = applyHistory({ ...agentAfter(message('session-1', 2, 'Go on')), historyMissing: true }, 'session-1', [onlyImages]);
      expect(loaded.task).toBe('2 images');
    });

    it('empties the chat when the user closes it', () => {
      expect(shown(agentAfter(message('session-1', 1, 'First task')))).toEqual(['First task']);
      expect(shown(agentAfter(message('session-1', 1, 'First task'), status('session-1', 2, 'cancelled')))).toEqual([]);
    });

    it('does not show the messages of the previous one', () => {
      const data = agentAfter(message('session-1', 1, 'First task'), status('session-1', 2, 'cancelled'), message('session-2', 1, 'Second task'));

      expect(shown(data)).toEqual(['Second task']);
      expect(data.historyMissing).toBe(false);
    });

    it('takes its task from what another agent sent, because the user wrote nothing', () => {
      const handoff = { ...message('session-1', 2, 'Build the page'), coordination: { itemId: 'item-1', kind: 'handoff', senderName: 'Backend' } } as RuntimeEvent;
      const data = agentAfter(status('session-1', 1, 'waiting_for_input'), handoff, message('session-1', 3, 'Go on'));

      expect(data.task).toBe('Build the page');
      expect(data.events[0].received?.senderName).toBe('Backend');
    });

    it('is also empty when the new session is known before its events', () => {
      const data = applyStartedSession(agentAfter(message('session-1', 1, 'First task')), { id: 'session-2', status: 'starting' }, 'Second task');

      expect(shown(data)).toEqual([]);
    });

    it('asks for the messages of one that is opened again, and keeps what arrives in the meantime', () => {
      const reopened = agentAfter(message('session-2', 1, 'Second task'), status('session-1', 3, 'waiting_for_input'), message('session-1', 4, 'Go on'));
      expect(reopened).toMatchObject({ sessionId: 'session-1', historyMissing: true });

      const complete = applyHistory(reopened, 'session-1', [message('session-1', 1, 'First task'), status('session-1', 2, 'cancelled'), status('session-1', 3, 'waiting_for_input')]);

      expect(shown(complete)).toEqual(['First task', 'Go on']);
      expect(complete).toMatchObject({ task: 'First task', sessionStatus: 'waiting_for_input', historyMissing: false });
      expect(applyHistory(complete, 'session-2', [])).toBe(complete);
    });

    it('opens one again before its event arrives, and changes nothing after it', () => {
      const session = { id: 'session-1', status: 'waiting_for_input', origin: 'live' } as const;
      const before = applyReopenedSession(agentAfter(message('session-2', 1, 'Second task')), session);
      expect(before).toMatchObject({ sessionId: 'session-1', sessionStatus: 'waiting_for_input', status: 'Idle', historyMissing: true, events: [] });

      const after = agentAfter(message('session-2', 1, 'Second task'), status('session-1', 3, 'waiting_for_input'));
      expect(applyReopenedSession(after, session)).toBe(after);
    });
  });
});

describe('queued messages', () => {
  const entriesOf = (events: RuntimeEvent[]) => events.reduce(applyRuntimeEvent, fixtureAgents).find((agent) => agent.id === base.agentId)?.data.events ?? [];
  const message = (eventId: string, content: string, queued = true): RuntimeEvent => ({ ...base, eventId, type: 'message.created', role: 'user', content, commandId: eventId, ...(queued ? { queued } : {}) });
  const activity = (eventId: string): RuntimeEvent => ({ ...base, eventId, type: 'activity.reported', summary: eventId });

  it('shows that a message waits until the agent receives it, where it receives it', () => {
    const waiting = entriesOf([message('later', 'Later'), activity('working')]);
    expect(waiting.map((entry) => [entry.id, entry.queue])).toEqual([['later', { status: 'queued' }], ['working', undefined]]);

    const received = entriesOf([message('later', 'Later'), activity('working'), { ...base, eventId: 'change', type: 'message.status_changed', messageEventId: 'later', status: 'delivered' }]);
    expect(received.map((entry) => [entry.id, entry.queue])).toEqual([['working', undefined], ['later', undefined]]);
  });

  it('says why the agent never received a message, and forgets one that the user withdrew', () => {
    const entries = entriesOf([
      message('stopped', 'Stopped'),
      message('withdrawn', 'Withdrawn'),
      { ...base, eventId: 'change-1', type: 'message.status_changed', messageEventId: 'stopped', status: 'discarded', reason: 'stopped' },
      { ...base, eventId: 'change-2', type: 'message.status_changed', messageEventId: 'withdrawn', status: 'withdrawn' },
    ]);

    expect(entries.map((entry) => [entry.id, entry.queue])).toEqual([['stopped', { status: 'discarded', reason: 'stopped' }]]);
  });

  it('does not wait for a message sent while the agent was free, nor for one that was not loaded', () => {
    const entries = entriesOf([message('now', 'Now', false), { ...base, eventId: 'change', type: 'message.status_changed', messageEventId: 'old', status: 'delivered' }]);

    expect(entries.map((entry) => [entry.id, entry.queue])).toEqual([['now', undefined]]);
  });
});

describe('actions shown before the backend confirms them', () => {
  const agent = fixtureAgents.find((candidate) => candidate.id === base.agentId)!;
  const data: AgentData = { ...agent.data, sessionId: base.sessionId, events: [] };
  const written = (commandId: string): RuntimeEvent => ({ ...base, eventId: 'written', type: 'message.created', role: 'user', content: 'Fix it', commandId });
  const project = (agentData: AgentData, event: RuntimeEvent) => applyRuntimeEvent([{ ...agent, data: agentData }], event)[0].data;

  it('shows a message at once and replaces it with the one that the backend writes', () => {
    const sending = addSendingMessage(data, 'command-1', 'Fix it');
    expect(sending.events.map((entry) => [entry.content, entry.sending?.status])).toEqual([['Fix it', 'sending']]);

    const confirmed = project(sending, written('command-1'));
    expect(confirmed.events.map((entry) => [entry.id, entry.sending])).toEqual([['written', undefined]]);
  });

  it('keeps a message that takes long, and still replaces it when it arrives', () => {
    const slow = markMessageUnconfirmed(addSendingMessage(data, 'command-1', 'Fix it'), 'command-1');
    expect(slow.events[0].sending?.status).toBe('unconfirmed');
    // Another message of the user does not confirm this one.
    expect(project(slow, written('command-2')).events.filter((entry) => entry.sending)).toHaveLength(1);

    expect(project(slow, written('command-1')).events.map((entry) => entry.id)).toEqual(['written']);
  });

  it('takes back a message that the backend refused, and ignores one that already arrived', () => {
    expect(dropSendingMessage(addSendingMessage(data, 'command-1', 'Fix it'), 'command-1').events).toEqual([]);
    expect(markMessageUnconfirmed(data, 'command-1')).toBe(data);
  });

  it('names the images of a message that is being sent', () => {
    const image = new File(['x'], 'screen.png', { type: 'image/png' });
    expect(addSendingMessage(data, 'command-1', '', [image]).events[0].content).toBe('Files: screen.png');
  });

  it('does not repeat a message that arrives with the history', () => {
    const sending = addSendingMessage(data, 'command-1', 'Fix it');
    expect(applyHistory(sending, base.sessionId, [written('command-1')]).events.map((entry) => entry.id)).toEqual(['written']);
  });

  it('marks an approval while its answer goes, and removes it once the backend resolved it', () => {
    const waiting = { ...data, actions: [approvalAction({ id: 'approval-1', title: 'Allow Bash?', summary: 'ls' })] };
    const applying = markApplying(waiting, 'approval-1', 'approved');
    expect(applying.actions?.[0].applying).toBe('approved');
    expect(markApplying(applying, 'approval-1', undefined).actions?.[0].applying).toBeUndefined();

    const resolved = removeAction(applying, 'approval-1');
    expect(resolved.actions).toEqual([]);
    // Its event arrives later and changes nothing.
    expect(project(resolved, { ...base, type: 'approval.resolved', approvalId: 'approval-1', resolution: 'approved' }).actions).toEqual([]);
  });

  it('shows the first message of a conversation while its session starts', () => {
    const idle: AgentData = { ...agent.data, sessionId: undefined, events: [] };
    const sending = addSendingMessage(idle, 'command-1', 'Fix it');
    // The answer that creates the session, and its first events, can come in any order.
    const started = applyStartedSession(sending, { id: 'session-new', status: 'starting' }, 'Fix it');
    expect(started.events.map((entry) => entry.sending?.commandId)).toEqual(['command-1']);
    const status: RuntimeEvent = { ...base, sessionId: 'session-new', type: 'session.status_changed', status: 'running' };
    const beforeAnswer = project(sending, status);
    expect(beforeAnswer.events.map((entry) => entry.sending?.commandId)).toEqual(['command-1']);

    const confirmed = project(beforeAnswer, { ...written('command-1'), sessionId: 'session-new' });
    expect(confirmed.events.map((entry) => entry.id)).toEqual(['written']);
  });

  it('hides an action as soon as it is answered, and shows it again only if it still waits', () => {
    const waiting = { ...data, actions: [approvalAction({ id: 'approval-1', title: 'Allow Bash?', summary: 'ls' }), approvalAction({ id: 'approval-2', title: 'Allow Edit?', summary: 'a.ts' })] };
    const applying = markApplying(waiting, 'approval-1', 'approved');
    expect(pendingActions(applying).map((action) => action.id)).toEqual(['approval-2']);
    expect(getInboxItems([{ ...agent, data: applying }]).map((item) => item.id)).not.toContain('approval-1');

    // Two answers in a row: taking back the first leaves the second hidden.
    const both = markApplying(applying, 'approval-2', 'rejected');
    expect(pendingActions(markApplying(both, 'approval-1', undefined)).map((action) => action.id)).toEqual(['approval-1']);

    // The backend applied it but its answer was lost: its event removes it, and showing it again later changes nothing.
    const resolved = project(applying, { ...base, type: 'approval.resolved', approvalId: 'approval-1', resolution: 'approved' });
    const later = markApplying(resolved, 'approval-1', undefined);
    expect(later).toBe(resolved);
    expect(pendingActions(later).map((action) => action.id)).toEqual(['approval-2']);
  });

  it('settles a lost answer with what the backend has, not with a guess', () => {
    const waiting = { ...data, actions: [approvalAction({ id: 'approval-1', title: 'Allow Bash?', summary: 'ls' })] };
    const applying = markApplying(waiting, 'approval-1', 'approved');
    // The backend resolved it, and the stream is down: it stays gone.
    expect(pendingActions(settleAction(applying, 'approval-1', false))).toEqual([]);
    // The backend never got it: it shows again.
    expect(pendingActions(settleAction(applying, 'approval-1', true)).map((action) => action.id)).toEqual(['approval-1']);
  });

  it('shows a stopped or closed session at once, and takes it back only while nothing changed it', () => {
    const working: AgentData = { ...data, sessionStatus: 'running', status: 'Working' };
    const stopping = showSessionStatus(working, base.sessionId, 'cancelling');
    expect(stopping).toMatchObject({ sessionStatus: 'cancelling', status: 'Working' });
    expect(showSessionStatus(working, base.sessionId, 'cancelled')).toMatchObject({ sessionStatus: 'cancelled', status: 'Idle' });

    expect(showSessionStatus(stopping, base.sessionId, 'running', 'cancelling').sessionStatus).toBe('running');
    // Its event came first, or another session began: nothing is undone.
    const stopped = { ...stopping, sessionStatus: 'waiting_for_input' as const };
    expect(showSessionStatus(stopped, base.sessionId, 'running', 'cancelling')).toBe(stopped);
    expect(showSessionStatus(stopping, 'session-2', 'running', 'cancelling')).toBe(stopping);
  });

  it('keeps an answered question that was not loaded, so its answer has an entry', () => {
    const questions = [{ header: 'Pick', question: 'Which one?', options: [{ label: 'A', description: '' }], multiSelect: false, allowOther: false, isSecret: false }];
    const waiting = { ...data, actions: [questionAction({ id: 'question-1', questions })] };

    const answered = removeAction(waiting, 'question-1');
    expect(answered.actions).toEqual([]);
    expect(answered.events.map((entry) => [entry.id, entry.question?.status])).toEqual([['question-1', 'pending']]);
  });
});
