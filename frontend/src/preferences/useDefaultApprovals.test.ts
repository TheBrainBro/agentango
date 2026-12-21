import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { loadDefaultApprovals, useDefaultApprovals } from './useDefaultApprovals';

describe('the approvals of new agents', () => {
  afterEach(() => localStorage.clear());

  it('are Ask until the user changes them, and are remembered', () => {
    const { result } = renderHook(() => useDefaultApprovals());
    expect(result.current[0]).toBe('ask');
    act(() => result.current[1]('auto_review'));
    expect(result.current[0]).toBe('auto_review');
    expect(loadDefaultApprovals()).toBe('auto_review');
  });

  it('are Ask when what is stored is not known', () => {
    localStorage.setItem('agentango.new-agents.approvals', '"everything"');
    expect(loadDefaultApprovals()).toBe('ask');
  });
});
