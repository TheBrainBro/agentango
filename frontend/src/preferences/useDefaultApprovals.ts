import { useCallback, useState } from 'react';

import type { ApprovalMode } from '../api/contracts';
import { loadStoredValue } from '../storage';

const KEY = 'agentango.new-agents.approvals';

export function loadDefaultApprovals(): ApprovalMode {
  return loadStoredValue<unknown>(KEY, 'ask') === 'auto_review' ? 'auto_review' : 'ask';
}

/** The approvals that new agents start with. This browser remembers them, for every project. */
export function useDefaultApprovals(): [ApprovalMode, (mode: ApprovalMode) => void] {
  const [mode, setMode] = useState(loadDefaultApprovals);
  const change = useCallback((next: ApprovalMode) => {
    setMode(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  }, []);
  return [mode, change];
}
