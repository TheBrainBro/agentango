import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import type { AgentData, TimelineEntry, ToolCall } from '../types/canvas';
import { currentTask, entryLabel, messageSummary, isVisibleEntry, presentActivity, presentAgentState, presentContextUsage, progressLabel } from './presentation';

describe('timeline entries', () => {
  it('hides provider hook plumbing, but not a message with the same text', () => {
    expect(isVisibleEntry({ id: '1', type: 'activity', content: 'Hook Started' })).toBe(false);
    expect(isVisibleEntry({ id: '2', type: 'activity', content: 'Init' })).toBe(false);
    expect(isVisibleEntry({ id: '3', type: 'user', content: 'init' })).toBe(true);
  });

  it.each(['Task started', 'Task notification', 'Thinking tokens', 'Commands changed', 'Permission check status', 'Vcs state changed', 'Code change published', 'Reasoning about the next step'])('hides "%s" from older sessions', (content) => {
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

describe('message summary', () => {
  it('is the text, or how many files a message without text has', () => {
    const png = { mediaType: 'image/png' };
    const pdf = { mediaType: 'application/pdf' };
    expect(messageSummary('Look at this', [png])).toBe('Look at this');
    expect(messageSummary('', [png])).toBe('Image');
    expect(messageSummary('', [png, { type: 'image/jpeg' }])).toBe('2 images');
    expect(messageSummary('', [pdf])).toBe('File');
    expect(messageSummary('', [png, pdf])).toBe('2 files');
    expect(messageSummary('')).toBe('');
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

const step = (id: string, tool: Partial<ToolCall>): TimelineEntry => ({ id, type: 'activity', content: 'Using a tool', tool: { kind: 'tool', name: '', detail: '', description: '', ...tool } });

describe('activity of an agent card', () => {
  const working: AgentData = { ...fixtureAgents[0].data, status: 'Working', sessionId: 'session-1', sessionStatus: 'running' };

  it.each([
    [{ kind: 'command', detail: 'npm test\nnpm run lint' }, 'Running npm test'],
    [{ kind: 'command', detail: 'cd /code; npm test', description: 'Run the tests' }, 'Run the tests'],
    [{ kind: 'edit', detail: '/code/src/layout.ts' }, 'Editing layout.ts'],
    [{ kind: 'read', detail: '' }, 'Reading a file'],
    [{ kind: 'web', detail: 'https://example.com/docs' }, 'Browsing example.com/docs'],
    [{ kind: 'web', name: 'WebSearch', detail: 'react flow handles' }, 'Searching the web for react flow handles'],
    [{ kind: 'tool', name: 'list_issues' }, 'Using list_issues'],
    [{ kind: 'reasoning' }, 'Thinking…'],
  ] as Array<[Partial<ToolCall>, string]>)('says what it does with %o', (tool, expected) => {
    expect(presentActivity({ ...working, events: [step('1', tool)] })).toBe(expected);
  });

  it('says what it waits for when it does not work', () => {
    expect(presentActivity({ ...working, sessionStatus: 'cancelling' })).toBe('Stopping…');
    expect(presentActivity({ ...working, status: 'Blocked', sessionStatus: 'waiting_for_approval' })).toBe('Waiting for your approval');
    expect(presentActivity({ ...working, status: 'Idle', sessionStatus: 'waiting_for_input' })).toBe('Waiting for your next message');
    expect(presentActivity({ ...working, status: 'Idle', sessionStatus: 'completed' })).toBe('Ready when you are');
  });
});

describe('context usage', () => {
  const open = { provider: 'Codex' as const, sessionId: 'session-1', sessionStatus: 'waiting_for_input' as const, status: 'Idle' as const };

  it('says how full the context is, with its tokens', () => {
    expect(presentContextUsage({ ...open, contextUsage: { usedTokens: 15_594, maxTokens: 258_400, percentage: 6 } })).toEqual({
      label: 'Context 6%',
      detail: '15,594 of 258,400 tokens, after the last turn.',
      almostFull: false,
      fill: 0.06,
      level: 'low',
    });
  });

  it('warns when it is almost full, with what each provider allows', () => {
    const almostFull = { usedTokens: 160_000, maxTokens: 200_000, percentage: 80 };

    expect(presentContextUsage({ ...open, contextUsage: almostFull })).toMatchObject({
      label: 'Context 80%, almost full',
      almostFull: true,
      level: 'high',
      hint: 'Start a new conversation to keep working with room to spare.',
    });
    expect(presentContextUsage({ ...open, provider: 'Claude Code', contextUsage: almostFull })?.hint).toBe('Start a new conversation, or send /compact to summarize this one.');
    expect(presentContextUsage({ ...open, contextUsage: { ...almostFull, percentage: 79.9 } })?.almostFull).toBe(false);
  });

  it('colors the ring as the context fills, and never overflows it', () => {
    const at = (percentage: number) => presentContextUsage({ ...open, contextUsage: { usedTokens: 1, maxTokens: 1, percentage } });

    expect(at(49.9)?.level).toBe('low');
    expect(at(50)?.level).toBe('medium');
    expect(at(79.9)?.level).toBe('medium');
    expect(at(80)?.level).toBe('high');
    expect(at(104)?.fill).toBe(1);
  });

  it('shows what the provider did not report as unavailable, never as a number', () => {
    expect(presentContextUsage({ ...open, contextUsage: { usedTokens: null, maxTokens: null, percentage: null } })).toEqual({
      label: 'Context unavailable',
      detail: 'Codex did not say how full the context is.',
      almostFull: false,
      fill: null,
      level: 'unknown',
    });
    expect(presentContextUsage({ ...open, contextUsage: undefined })).toMatchObject({ label: 'Context unavailable', detail: 'It is known after the first turn ends.' });
  });

  it('shows nothing without an open conversation', () => {
    const reading = { usedTokens: 10, maxTokens: 100, percentage: 10 };

    expect(presentContextUsage({ ...open, sessionId: undefined, contextUsage: reading })).toBeNull();
    expect(presentContextUsage({ ...open, sessionStatus: 'cancelled', contextUsage: reading })).toBeNull();
  });
});
