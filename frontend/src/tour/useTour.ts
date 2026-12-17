import { useCallback, useEffect, useState } from 'react';

import { loadStoredValue } from '../storage';

export const TOUR_SEEN_KEY = 'agentango.tour.seen';

/**
 * Opens the tour once, the first time the interface is ready, and remembers in the browser that it
 * was seen, whether it was finished or skipped.
 */
export function useTour(ready: boolean) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (ready && !loadStoredValue(TOUR_SEEN_KEY, false)) setOpen(true);
  }, [ready]);

  const start = useCallback(() => setOpen(true), []);
  const close = useCallback(() => {
    try {
      localStorage.setItem(TOUR_SEEN_KEY, JSON.stringify(true));
    } catch {
      // Without storage the tour shows again next time, which is better than not closing it.
    }
    setOpen(false);
  }, []);

  return { open, start, close };
}
