import { useCallback, useState } from 'react';

import { loadStoredValue } from '../storage';

const KEY = 'agentango.canvas.snap-to-grid';

/** Whether agents snap to the grid. This browser remembers it, for every project. */
export function useSnapToGrid(): [boolean, (active: boolean) => void] {
  const [active, setActive] = useState(() => loadStoredValue<unknown>(KEY, false) === true);
  const change = useCallback((next: boolean) => {
    setActive(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  }, []);
  return [active, change];
}
