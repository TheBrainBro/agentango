import { describe, expect, it } from 'vitest';

import { entryLabel, isVisibleEntry, presentAgentState, progressLabel } from './presentation';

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
    ['Waiting', 'waiting_for_input'],
    ['Needs attention', 'waiting_for_approval'],
    ['Needs attention', 'failed'],
    ['Working', 'cancelling'],
    ['Idle', 'completed'],
  ] as const)('is not shown when the agent is %s (%s)', (status, sessionStatus) => {
    expect(progressLabel({ status, sessionStatus })).toBeNull();
  });
});

describe('agent state', () => {
  it.each([
    ['failed', 'Stopped with an error'],
    ['disconnected', 'Connection lost'],
    ['waiting_for_approval', 'Waiting for your approval'],
  ] as const)('says why a %s session needs attention', (sessionStatus, label) => {
    expect(presentAgentState({ status: 'Needs attention', sessionStatus })).toEqual({ label, tone: 'attention' });
  });
});
