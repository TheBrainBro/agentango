import { useEffect } from 'react';

import type { AgentangoApi } from '../api/client';
import type { AgentNode, AgentWorkspace } from '../types/canvas';

/** Keeps the branch and the changes of the agent on screen up to date: when it opens, when its
 * session changes, when `revision` changes and when the window gets the focus back. `onChange` has
 * to be stable. */
export function useAgentWorkspace(api: Pick<AgentangoApi, 'agentWorkspace'>, agent: AgentNode | undefined, onChange: (agentId: string, workspace: AgentWorkspace) => void, revision = 0) {
  const agentId = agent?.id;
  const projectId = agent?.data.project;
  const sessionId = agent?.data.sessionId;
  const sessionStatus = agent?.data.sessionStatus;

  useEffect(() => {
    if (!agentId || !projectId) return;
    let active = true;
    let last = 0;
    const load = () => {
      const request = ++last;
      void api.agentWorkspace(projectId, agentId)
        // An older answer can arrive later.
        .then((workspace) => { if (active && request === last) onChange(agentId, workspace); })
        .catch(() => undefined);
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      active = false;
      window.removeEventListener('focus', load);
    };
  }, [api, agentId, projectId, sessionId, sessionStatus, onChange, revision]);
}
