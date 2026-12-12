import { describe, expect, it } from 'vitest';

import { presentRuntimeEvent } from './presentation';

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
