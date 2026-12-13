import { describe, expect, it } from 'vitest';

import { needsNewSession } from './session';

describe('session reuse', () => {
  it('starts a new session when a reusable agent is idle', () => {
    expect(needsNewSession({ sessionId: 'completed-session', status: 'Idle' })).toBe(true);
  });

  it('continues the active session while the agent is working', () => {
    expect(needsNewSession({ sessionId: 'active-session', status: 'Working' })).toBe(false);
  });

  it('starts a new session after a failure, even though the agent needs attention', () => {
    expect(needsNewSession({ sessionId: 'failed-session', sessionStatus: 'failed', status: 'Needs attention' })).toBe(true);
  });

  it('keeps the session while it waits for an approval or is disconnected', () => {
    expect(needsNewSession({ sessionId: 'session', sessionStatus: 'waiting_for_approval', status: 'Needs attention' })).toBe(false);
    expect(needsNewSession({ sessionId: 'session', sessionStatus: 'disconnected', status: 'Needs attention' })).toBe(false);
  });
});
