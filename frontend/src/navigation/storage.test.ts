import { beforeEach, describe, expect, it } from 'vitest';

import {
  defaultNavigationState,
  loadNavigationState,
  saveNavigationState,
} from './storage';

describe('navigation storage', () => {
  beforeEach(() => localStorage.clear());

  it('restores valid view and selection state', () => {
    const state = {
      ...defaultNavigationState,
      view: 'Focus' as const,
      project: 'Project Alpha',
      selectedAgentId: 'agent-frontend',
    };
    saveNavigationState(state);
    expect(loadNavigationState()).toEqual(state);
  });

  it('restores the Usage view', () => {
    const state = { ...defaultNavigationState, view: 'Usage' as const };
    saveNavigationState(state);
    expect(loadNavigationState()).toEqual(state);
  });

  it('falls back when stored state is invalid', () => {
    localStorage.setItem('agentango.navigation.v1', JSON.stringify({ version: 1, view: 'Board' }));
    expect(loadNavigationState()).toEqual(defaultNavigationState);
  });
});
