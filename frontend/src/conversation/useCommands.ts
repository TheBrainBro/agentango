import { useEffect, useState } from 'react';

import type { ApiCommand } from '../api/contracts';

/** The commands of the agent. They are read each time the list opens, because a skill can be new, and
 * the last ones stay in the meantime. */
export function useCommands(load: (() => Promise<ApiCommand[]>) | undefined, open: boolean): { commands: ApiCommand[] | null; failed: boolean } {
  const [commands, setCommands] = useState<ApiCommand[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!load || !open) return;
    let closed = false;
    setFailed(false);
    load()
      .then((loaded) => { if (!closed) setCommands(loaded); })
      .catch(() => { if (!closed) setFailed(true); });
    return () => { closed = true; };
  }, [load, open]);

  return { commands, failed };
}
