import { describe, expect, it } from 'vitest';

import { canStop, isBusy, needsNewSession } from './session';

describe('session reuse', () => {
  it('starts a new session when a reusable agent is idle', () => {
    expect(needsNewSession({ sessionId: 'completed-session', status: 'Idle' })).toBe(true);
  });

  it('continues the active session while the agent is working', () => {
    expect(needsNewSession({ sessionId: 'active-session', status: 'Working' })).toBe(false);
  });

  it('starts a new session after a failure, even though the agent needs attention', () => {
    expect(needsNewSession({ sessionId: 'failed-session', sessionStatus: 'failed', status: 'Blocked' })).toBe(true);
  });

  it('keeps the session while it waits for an approval or is disconnected', () => {
    expect(needsNewSession({ sessionId: 'session', sessionStatus: 'waiting_for_approval', status: 'Blocked' })).toBe(false);
    expect(needsNewSession({ sessionId: 'session', sessionStatus: 'disconnected', status: 'Blocked' })).toBe(false);
  });
});

describe('an agent in the queue', () => {
  const queued = { sessionId: 'session', sessionStatus: 'queued', status: 'Idle' } as const;

  it('can be stopped, archived and deleted, and takes more messages', () => {
    expect(canStop(queued)).toBe(true);
    expect(isBusy(queued)).toBe(false);
    expect(needsNewSession(queued)).toBe(false);
  });

  it('is the only idle one with something to stop', () => {
    expect(canStop({ sessionStatus: 'waiting_for_input', status: 'Idle' })).toBe(false);
    expect(canStop({ sessionStatus: 'running', status: 'Working' })).toBe(true);
  });
});
