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

  it('returns no selection for an empty project', () => {
    expect(selectFocusAgent([], null)).toBeUndefined();
  });
});
