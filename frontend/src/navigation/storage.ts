import { loadStoredValue } from '../storage';

const STORAGE_KEY = 'agentango.navigation.v1';

export type NavigationState = {
  version: 1;
  view: 'Canvas' | 'Focus' | 'Inbox' | 'Usage';
  project: string;
  selectedAgentId: string | null;
  selectedActionId: string | null;
};

export const defaultNavigationState: NavigationState = {
  version: 1,
  view: 'Canvas',
  project: 'All projects',
  selectedAgentId: null,
  selectedActionId: null,
};

function isNavigationState(value: unknown): value is NavigationState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<NavigationState>;
  return (
    candidate.version === 1 &&
    ['Canvas', 'Focus', 'Inbox', 'Usage'].includes(candidate.view ?? '') &&
    typeof candidate.project === 'string' &&
    (candidate.selectedAgentId === null || typeof candidate.selectedAgentId === 'string') &&
    (candidate.selectedActionId === null || typeof candidate.selectedActionId === 'string')
  );
}

export function loadNavigationState(): NavigationState {
  const stored = loadStoredValue<unknown>(STORAGE_KEY, defaultNavigationState);
  return isNavigationState(stored) ? stored : defaultNavigationState;
}

export function saveNavigationState(state: NavigationState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}
