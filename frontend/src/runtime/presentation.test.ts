import { describe, expect, it } from 'vitest';

import { presentRuntimeEvent } from './presentation';

describe('runtime event presentation', () => {
  it('does not expose the internal simulator label', () => {
    expect(presentRuntimeEvent('Simulated session initialized')).toBe('Session started');
  });

  it('preserves ordinary activity messages', () => {
    expect(presentRuntimeEvent('You: Review the issue')).toBe('You: Review the issue');
  });
});
