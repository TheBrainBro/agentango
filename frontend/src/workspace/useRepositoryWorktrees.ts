import { useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { ApiRepository, RepositoryWorktrees } from '../api/contracts';

/** Whether the agents of a codebase can have their own worktree. Null until it is known, or when it
 * cannot be read: the backend checks it again when the agent is created. */
export function useRepositoryWorktrees(api: Pick<AgentangoApi, 'repositoryWorktrees'>, repository?: ApiRepository): RepositoryWorktrees | null {
  const [loaded, setLoaded] = useState<{ key: string; worktrees: RepositoryWorktrees } | null>(null);
  // The same codebase can get another folder.
  const key = repository ? `${repository.id}:${repository.localPath}` : '';
  const projectId = repository?.projectId;
  const repositoryId = repository?.id;

  useEffect(() => {
    if (!projectId || !repositoryId) return;
    let active = true;
    const load = () => void api.repositoryWorktrees(projectId, repositoryId)
      .then((worktrees) => { if (active) setLoaded({ key, worktrees }); })
      .catch(() => undefined);
    load();
    // The user can commit, or create a branch, in the terminal.
    window.addEventListener('focus', load);
    return () => {
      active = false;
      window.removeEventListener('focus', load);
    };
  }, [api, key, projectId, repositoryId]);

  return loaded?.key === key ? loaded.worktrees : null;
}
