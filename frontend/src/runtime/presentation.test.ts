import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { currentTask, entryLabel, isVisibleEntry, presentAgentState, progressLabel } from './presentation';

describe('timeline entries', () => {
  it('hides provider hook plumbing, but not a message with the same text', () => {
    expect(isVisibleEntry({ id: '1', type: 'activity', content: 'Hook Started' })).toBe(false);
    expect(isVisibleEntry({ id: '2', type: 'activity', content: 'Init' })).toBe(false);
    expect(isVisibleEntry({ id: '3', type: 'user', content: 'init' })).toBe(true);
  });

  it.each(['Task started', 'Task notification', 'Thinking tokens', 'Reasoning about the next step'])('hides "%s" from older sessions', (content) => {
    expect(isVisibleEntry({ id: '1', type: 'activity', content })).toBe(false);
  });

  it('prefers the description the provider gives over the kind of tool', () => {
    const tool = { kind: 'command' as const, name: 'Bash', detail: 'git status', description: '' };
    expect(entryLabel({ id: '1', type: 'activity', content: '', tool })).toBe('Command');
    expect(entryLabel({ id: '1', type: 'activity', content: '', tool: { ...tool, description: 'Show changes' } })).toBe('Show changes');
  });

  it('names a tool without a known kind, and not with the text it receives', () => {
    const tool = { kind: 'tool' as const, name: 'mcp__linear__create_issue', detail: '', description: 'The whole body of the issue' };
    expect(entryLabel({ id: '1', type: 'activity', content: '', tool })).toBe('mcp__linear__create_issue');
  });
});

describe('progress', () => {
  const tool = { kind: 'command' as const, name: 'Bash', detail: 'git status', description: '' };

  it('says whether the agent runs something or thinks', () => {
    const working = { status: 'Working', sessionStatus: 'running' } as const;
    expect(progressLabel(working)).toBe('Thinking…');
    expect(progressLabel(working, { id: '1', type: 'user', content: 'Hello' })).toBe('Thinking…');
    expect(progressLabel(working, { id: '1', type: 'activity', content: '', tool })).toBe('Working…');
    expect(progressLabel(working, { id: '1', type: 'activity', content: '', tool: { ...tool, kind: 'reasoning' } })).toBe('Thinking…');
  });

  it.each([
    ['Idle', 'waiting_for_input'],
    ['Blocked', 'waiting_for_approval'],
    ['Blocked', 'failed'],
    ['Working', 'cancelling'],
    ['Idle', 'completed'],
  ] as const)('is not shown when the agent is %s (%s)', (status, sessionStatus) => {
    expect(progressLabel({ status, sessionStatus })).toBeNull();
  });
});

describe('current task', () => {
  const data = { ...fixtureAgents[0].data, status: 'Idle' as const, task: 'Review the issues', sessionId: 'session-1' };

  it('keeps the task of an idle agent while its conversation is open', () => {
    expect(currentTask({ ...data, sessionStatus: 'waiting_for_input' })).toBe('Review the issues');
    expect(currentTask({ ...data, sessionStatus: 'completed' })).toBeNull();
  });
});

describe('agent state', () => {
  it.each([
    ['failed', 'Stopped with an error'],
    ['disconnected', 'Connection lost'],
    ['waiting_for_approval', 'Waiting for your approval'],
  ] as const)('says why a %s session needs attention', (sessionStatus, label) => {
    expect(presentAgentState({ status: 'Blocked', sessionStatus })).toEqual({ label, tone: 'blocked' });
  });

  it('tells a question from an approval', () => {
    const action = (kind: 'approval' | 'question') => ({ id: kind, kind, title: '', summary: '', age: '', resolvable: true });
    const label = (...kinds: Array<'approval' | 'question'>) => presentAgentState({ status: 'Blocked', sessionStatus: 'waiting_for_approval', actions: kinds.map(action) }).label;

    expect(label('question')).toBe('Waiting for your answer');
    expect(label('question', 'approval')).toBe('Waiting for your approval');
  });

  it('says that a disconnected session stopped with an error when it has one', () => {
    const lastFailure = { sessionId: 'session-1', message: 'Overloaded', occurredAt: '2026-01-01T00:00:00.000Z' };
    expect(presentAgentState({ status: 'Blocked', sessionStatus: 'disconnected', sessionId: 'session-1', lastFailure }).label).toBe('Stopped with an error');
    expect(presentAgentState({ status: 'Blocked', sessionStatus: 'disconnected', sessionId: 'session-2', lastFailure }).label).toBe('Connection lost');
  });
});
