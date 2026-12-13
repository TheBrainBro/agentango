import { describe, expect, it } from 'vitest';

import {
  getInspectorSession,
  initialInspectorState,
  inspectorReducer,
} from './state';

describe('inspector state', () => {
  it('preserves independent tabs and drafts for each agent', () => {
    const first = inspectorReducer(initialInspectorState, {
      type: 'set-tab',
      agentId: 'agent-campaign',
      tab: 'Environments',
    });
    const second = inspectorReducer(first, {
      type: 'set-instruction',
      agentId: 'agent-review',
      value: 'Review the diff',
    });

    expect(getInspectorSession(second, 'agent-campaign').activeTab).toBe('Environments');
    expect(getInspectorSession(second, 'agent-review').instructionDraft).toBe(
      'Review the diff',
    );
    expect(getInspectorSession(second, 'agent-campaign').instructionDraft).toBe('');
  });

  it('keeps what is marked in each question', () => {
    const drafts = [{ selected: ['develop'], usesOther: false, other: '' }];
    const first = inspectorReducer(initialInspectorState, { type: 'set-answers', agentId: 'agent-campaign', questionId: 'one', drafts });
    const second = inspectorReducer(first, { type: 'set-answers', agentId: 'agent-campaign', questionId: 'two', drafts: [] });

    expect(getInspectorSession(second, 'agent-campaign').answerDrafts).toEqual({ one: drafts, two: [] });
  });

  it('keeps drafts while toggling dock mode', () => {
    const withDraft = inspectorReducer(initialInspectorState, {
      type: 'set-instruction',
      agentId: 'agent-campaign',
      value: 'Continue from the API contract',
    });
    const docked = inspectorReducer(withDraft, { type: 'set-docked', docked: true });

    expect(docked.docked).toBe(true);
    expect(getInspectorSession(docked, 'agent-campaign').instructionDraft).toBe(
      'Continue from the API contract',
    );
  });

  it('restores a rejected instruction unless something else was written', () => {
    const restored = inspectorReducer(initialInspectorState, { type: 'restore-instruction', agentId: 'agent-campaign', value: 'Run tests' });
    const kept = inspectorReducer(restored, { type: 'restore-instruction', agentId: 'agent-campaign', value: 'Older text' });

    expect(getInspectorSession(kept, 'agent-campaign').instructionDraft).toBe('Run tests');
  });

  it('clears only the selected agent composer', () => {
    const withDrafts = inspectorReducer(
      inspectorReducer(initialInspectorState, {
        type: 'set-instruction',
        agentId: 'agent-campaign',
        value: 'Run tests',
      }),
      {
        type: 'set-instruction',
        agentId: 'agent-review',
        value: 'Review results',
      },
    );

    const cleared = inspectorReducer(withDrafts, {
      type: 'clear-instruction',
      agentId: 'agent-campaign',
    });

    expect(getInspectorSession(cleared, 'agent-campaign')).toMatchObject({
      instructionDraft: '',
    });
    expect(getInspectorSession(cleared, 'agent-review').instructionDraft).toBe('Review results');
  });
});

