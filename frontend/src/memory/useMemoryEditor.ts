import { useCallback, useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { BrainBroCollection, ProjectMemory } from '../api/contracts';

export type MemoryApi = Pick<AgentangoApi, 'projectMemory' | 'saveProjectMemory' | 'brainbroCollections'>;
export type MemoryEditor = ReturnType<typeof useMemoryEditor>;

/** `off`, `all` of BrainBro, or the id of a collection. */
export type MemoryChoice = 'off' | 'all' | { collectionId: string; collectionName: string };

function failure(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function choiceOf(memory: ProjectMemory): MemoryChoice {
  if (!memory.enabled) return 'off';
  return memory.collectionId ? { collectionId: memory.collectionId, collectionName: memory.collectionName ?? '' } : 'all';
}

const sameChoice = (first: MemoryChoice, second: MemoryChoice) => JSON.stringify(first) === JSON.stringify(second);

/** Where the agents of a project keep notes in BrainBro, while its dialog is open. It is saved with the project. */
export function useMemoryEditor(api: MemoryApi, projectId: string) {
  const [saved, setSaved] = useState<ProjectMemory | null>(null);
  const [choice, setChoiceValue] = useState<MemoryChoice>('all');
  const [collections, setCollections] = useState<BrainBroCollection[] | null>(null);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.projectMemory(projectId)
      .then((memory) => {
        if (!active) return;
        setSaved(memory);
        setChoiceValue(choiceOf(memory));
        if (!memory.connected) return;
        api.brainbroCollections()
          .then((found) => { if (active) setCollections(found); })
          .catch((caught: unknown) => { if (active) setCollectionsError(failure(caught, 'The collections of BrainBro could not be loaded.')); });
      })
      .catch((caught: unknown) => { if (active) setLoadError(failure(caught, 'The memory settings could not be loaded.')); });
    return () => { active = false; };
  }, [api, projectId]);

  const setChoice = useCallback((next: MemoryChoice) => { setChoiceValue(next); setError(null); }, []);
  const dirty = saved !== null && !sameChoice(choice, choiceOf(saved));

  /** Save the choice. Rejects, with the reason in `error`, when it cannot be saved. */
  const save = useCallback(async () => {
    if (!dirty) return;
    const input = choice === 'off'
      ? { enabled: false }
      : choice === 'all' ? { enabled: true } : { enabled: true, ...choice };
    try {
      const next = await api.saveProjectMemory(projectId, input);
      setSaved(next);
      setChoiceValue(choiceOf(next));
    } catch (caught) {
      setError(failure(caught, 'The memory settings could not be saved.'));
      throw caught;
    }
  }, [api, choice, dirty, projectId]);

  return { saved, choice, setChoice, collections, collectionsError, dirty, save, loadError, error };
}
