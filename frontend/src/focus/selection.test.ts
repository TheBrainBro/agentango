import { describe, expect, it } from 'vitest';

import { demoAgents } from '../data/demo';
import { selectFocusAgent } from './selection';

describe('Focus selection', () => {
  it('keeps a valid selection', () => {
    expect(selectFocusAgent(demoAgents, 'agent-review')?.id).toBe('agent-review');
  });

  it('prefers an agent that needs attention', () => {
    expect(selectFocusAgent(demoAgents, 'missing')?.id).toBe('agent-frontend');
  });

  it('returns no selection for an empty project', () => {
    expect(selectFocusAgent([], null)).toBeUndefined();
  });
});
