import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';

import type { AgentangoApi } from '../api/client';
import type { AgentNode } from '../types/canvas';
import { applyHistory } from './projection';

/** Loads the beginning of a conversation that was opened again, here or in another tab. */
export function useMissingHistory(
  api: Pick<AgentangoApi, 'sessionEvents'>,
  nodes: AgentNode[],
  setNodes: Dispatch<SetStateAction<AgentNode[]>>,
  onError: (error: unknown) => void,
): void {
  const loading = useRef(new Set<string>());

  useEffect(() => {
    for (const { id, data: { project, sessionId, historyMissing } } of nodes) {
      if (!historyMissing || !sessionId || loading.current.has(sessionId)) continue;
      loading.current.add(sessionId);
      void api.sessionEvents(project, sessionId)
        .then((events) => setNodes((current) => current.map((node) => node.id === id ? { ...node, data: applyHistory(node.data, sessionId, events) } : node)))
        .catch(onError)
        .finally(() => loading.current.delete(sessionId));
    }
  }, [api, nodes, onError, setNodes]);
}
