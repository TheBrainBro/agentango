import { describe, expect, it } from 'vitest';

import { needsNewSession } from './session';

describe('session reuse', () => {
  it('starts a new session when a reusable agent is idle', () => {
    expect(needsNewSession({ sessionId: 'completed-session', status: 'Idle' })).toBe(true);
  });

  it('continues the active session while the agent is working', () => {
    expect(needsNewSession({ sessionId: 'active-session', status: 'Working' })).toBe(false);
  });
});
