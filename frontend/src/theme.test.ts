import { describe, expect, it } from 'vitest';

import { normalizeTheme } from './theme';

describe('normalizeTheme', () => {
  it('uses dark mode when no valid preference exists', () => {
    expect(normalizeTheme(undefined)).toBe('dark');
    expect(normalizeTheme('system')).toBe('dark');
  });

  it('preserves an explicit light preference', () => {
    expect(normalizeTheme('light')).toBe('light');
  });
});
