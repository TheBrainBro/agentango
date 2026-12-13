import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { selectFocusAgent } from './selection';

describe('Focus selection', () => {
  it('keeps a valid selection', () => {
    expect(selectFocusAgent(fixtureAgents, 'agent-review')?.id).toBe('agent-review');
  });

  it('prefers an agent that needs attention', () => {
    expect(selectFocusAgent(fixtureAgents, 'missing')?.id).toBe('agent-frontend');
  });

  it('prefers an idle agent with an open conversation over one without it', () => {
    const [first, second] = fixtureAgents.map((agent) => ({ ...agent, data: { ...agent.data, status: 'Idle' as const } }));
    const open = { ...second, data: { ...second.data, sessionId: 'session-1', sessionStatus: 'waiting_for_input' as const } };

    expect(selectFocusAgent([first, open], null)?.id).toBe(second.id);
  });

  it('returns no selection for an empty project', () => {
    expect(selectFocusAgent([], null)).toBeUndefined();
  });
});
