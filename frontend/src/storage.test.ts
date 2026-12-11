import { loadStoredValue } from './storage';
import { beforeEach, describe, expect, it } from 'vitest';

describe('loadStoredValue', () => {
  beforeEach(() => localStorage.clear());

  it('returns parsed browser state', () => {
    localStorage.setItem('agentango.test', JSON.stringify({ enabled: true }));

    expect(loadStoredValue('agentango.test', { enabled: false })).toEqual({ enabled: true });
  });

  it('falls back when browser state is malformed', () => {
    localStorage.setItem('agentango.test', '{invalid');

    expect(loadStoredValue('agentango.test', ['fallback'])).toEqual(['fallback']);
  });
});

