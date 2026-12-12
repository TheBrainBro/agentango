import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import {
  getEligibleHandoffAgents,
  getInspectorSession,
  initialInspectorState,
  inspectorReducer,
} from './state';

describe('inspector state', () => {
  it('preserves independent tabs and drafts for each agent', () => {
    const first = inspectorReducer(initialInspectorState, {
      type: 'set-tab',
      agentId: 'agent-campaign',
      tab: 'Handoff',
    });
    const second = inspectorReducer(first, {
      type: 'set-instruction',
      agentId: 'agent-review',
      value: 'Review the diff',
    });

    expect(getInspectorSession(second, 'agent-campaign').activeTab).toBe('Handoff');
    expect(getInspectorSession(second, 'agent-review').instructionDraft).toBe(
      'Review the diff',
    );
    expect(getInspectorSession(second, 'agent-campaign').instructionDraft).toBe('');
  });

  it('keeps drafts while toggling dock mode', () => {
    const withDraft = inspectorReducer(initialInspectorState, {
      type: 'set-handoff-draft',
      agentId: 'agent-campaign',
      value: 'Continue from the API contract',
    });
    const docked = inspectorReducer(withDraft, { type: 'set-docked', docked: true });

    expect(docked.docked).toBe(true);
    expect(getInspectorSession(docked, 'agent-campaign').handoffDraft).toBe(
      'Continue from the API contract',
    );
  });

  it('clears only the submitted composer', () => {
    const withDrafts = inspectorReducer(
      inspectorReducer(initialInspectorState, {
        type: 'set-instruction',
        agentId: 'agent-campaign',
        value: 'Run tests',
      }),
      {
        type: 'set-handoff-draft',
        agentId: 'agent-campaign',
        value: 'Review results',
      },
    );

    const cleared = inspectorReducer(withDrafts, {
      type: 'clear-instruction',
      agentId: 'agent-campaign',
    });

    expect(getInspectorSession(cleared, 'agent-campaign')).toMatchObject({
      instructionDraft: '',
      handoffDraft: 'Review results',
    });
  });

  it('limits handoffs to agents in the same project', () => {
    const source = fixtureAgents[0];
    const eligible = getEligibleHandoffAgents(fixtureAgents, source);

    expect(eligible.map((agent) => agent.id)).toEqual([
      'agent-review',
      'agent-frontend',
    ]);
  });
});

