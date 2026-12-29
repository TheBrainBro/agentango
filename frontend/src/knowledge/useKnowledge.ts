import { useCallback, useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { KnowledgeDraft, KnowledgeEntry, KnowledgeKind } from '../api/contracts';

export type KnowledgeApi = Pick<AgentangoApi, 'knowledge' | 'createKnowledge' | 'updateKnowledge' | 'deleteKnowledge'>;
export type KnowledgeState = ReturnType<typeof useKnowledge>;

/** The search waits for the user to stop typing. */
export const SEARCH_DELAY_MS = 250;

function failure(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** The knowledge of a project while its dialog is open. `revision` changes with each of its events, also the ones of the agents. */
export function useKnowledge(api: KnowledgeApi, projectId: string, revision: number) {
  const [entries, setEntries] = useState<KnowledgeEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KnowledgeKind | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searched, setSearched] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setSearched(query), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let active = true;
    api.knowledge(projectId, { query: searched, kind })
      .then((result) => {
        if (!active) return;
        setEntries(result);
        setLoadError(null);
      })
      .catch((error: unknown) => { if (active) setLoadError(failure(error, 'Agentango could not load the knowledge.')); });
    return () => { active = false; };
  }, [api, projectId, searched, kind, revision]);

  /** Creates it without `entryId`. The event brings it to the list too, so it only replaces what is there. */
  const save = useCallback(async (draft: KnowledgeDraft, entryId?: string) => {
    const entry = entryId ? await api.updateKnowledge(projectId, entryId, draft) : await api.createKnowledge(projectId, draft);
    setEntries((current) => current && [entry, ...current.filter((item) => item.id !== entry.id)]);
    return entry;
  }, [api, projectId]);

  const remove = useCallback(async (entryId: string) => {
    await api.deleteKnowledge(projectId, entryId);
    setEntries((current) => current && current.filter((item) => item.id !== entryId));
  }, [api, projectId]);

  return { entries, query, setQuery, kind, setKind, loadError, save, remove, filtered: Boolean(searched.trim() || kind) };
}
