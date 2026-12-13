import { describe, expect, it } from 'vitest';

import { presentAgentState, presentRuntimeEvent } from './presentation';

describe('runtime event presentation', () => {
  it('does not expose the internal simulator label', () => {
    expect(presentRuntimeEvent('Simulated session initialized')).toEqual({ label: 'Session', content: 'Started' });
  });

  it('preserves ordinary activity messages', () => {
    expect(presentRuntimeEvent('You: Review the issue')).toEqual({ label: 'Your message', content: 'Review the issue' });
  });

  it('hides provider hook plumbing', () => {
    expect(presentRuntimeEvent('Hook Started')).toBeNull();
    expect(presentRuntimeEvent('Init')).toBeNull();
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
