import { describe, expect, it } from 'vitest';

import { entryLabel, isVisibleEntry, presentAgentState } from './presentation';

describe('timeline entries', () => {
  it('hides provider hook plumbing, but not a message with the same text', () => {
    expect(isVisibleEntry({ id: '1', type: 'activity', content: 'Hook Started' })).toBe(false);
    expect(isVisibleEntry({ id: '2', type: 'activity', content: 'Init' })).toBe(false);
    expect(isVisibleEntry({ id: '3', type: 'user', content: 'init' })).toBe(true);
  });

  it('prefers the description the provider gives over the kind of tool', () => {
    const tool = { kind: 'command' as const, name: 'Bash', detail: 'git status', description: '' };
    expect(entryLabel({ id: '1', type: 'activity', content: '', tool })).toBe('Command');
    expect(entryLabel({ id: '1', type: 'activity', content: '', tool: { ...tool, description: 'Show changes' } })).toBe('Show changes');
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
