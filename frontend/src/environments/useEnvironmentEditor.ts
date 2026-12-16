import { useCallback, useEffect, useMemo, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { EnvironmentGraphSuggestion } from '../api/contracts';
import { EMPTY_GRAPH, fromDraft, fromSaved, toDraft, type EditorGraph } from './draft';

export type EnvironmentsApi = Pick<AgentangoApi, 'activeEnvironmentGraph' | 'saveEnvironmentGraph' | 'environmentGraphYaml' | 'importEnvironmentGraph' | 'environmentGraphSuggestions'>;

/** What the editor says about the environments file of the codebase. */
export type FileNotice =
  | { kind: 'loaded'; suggestion: EnvironmentGraphSuggestion }
  | { kind: 'differs'; suggestion: EnvironmentGraphSuggestion };

export type EnvironmentEditor = ReturnType<typeof useEnvironmentEditor>;

function failure(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

const sameGraph = (first: EditorGraph, second: EditorGraph) => JSON.stringify(toDraft(first)) === JSON.stringify(toDraft(second));

/**
 * The environments of a project while its dialog is open. With no saved graph, the environments file of the codebase
 * is loaded, and it is saved with the project only once the user has looked at it.
 */
export function useEnvironmentEditor(api: EnvironmentsApi, projectId: string) {
  const [graph, setGraph] = useState<EditorGraph | null>(null);
  const [saved, setSaved] = useState<EditorGraph>(EMPTY_GRAPH);
  const [version, setVersion] = useState<number | null>(null);
  const [protectedBranches, setProtectedBranches] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<EnvironmentGraphSuggestion[]>([]);
  const [notice, setNotice] = useState<FileNotice | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api.activeEnvironmentGraph(projectId), api.environmentGraphSuggestions(projectId)])
      .then(([current, found]) => {
        if (!active) return;
        const savedGraph = current.graph ? fromSaved(current.graph) : EMPTY_GRAPH;
        const file = found.find((item) => item.source === 'repository' && item.graph);
        setSaved(savedGraph);
        setVersion(current.graph?.version ?? null);
        setProtectedBranches(current.protectedBranches);
        setSuggestions(found);
        if (!current.graph && file?.graph) {
          setGraph(fromDraft(file.graph));
          setNotice({ kind: 'loaded', suggestion: file });
        } else {
          setGraph(savedGraph);
          if (file && file.matchesSaved === false) setNotice({ kind: 'differs', suggestion: file });
        }
      })
      .catch((caught: unknown) => { if (active) setLoadError(failure(caught, 'The environments could not be loaded.')); });
    return () => { active = false; };
  }, [api, projectId]);

  const change = useCallback((next: EditorGraph) => { setGraph(next); setError(null); }, []);

  const applySuggestion = useCallback((suggestion: EnvironmentGraphSuggestion) => {
    if (!suggestion.graph) return;
    change(fromDraft(suggestion.graph));
    setNotice(null);
  }, [change]);

  const importFile = useCallback(async (file: File) => {
    try {
      change(fromDraft(await api.importEnvironmentGraph(projectId, await file.text())));
      setNotice(null);
    } catch (caught) {
      setError(failure(caught, 'The file could not be read.'));
    }
  }, [api, projectId, change]);

  /** A graph loaded on its own from the file does not count until the user has seen it. */
  const dirty = useMemo(() => graph !== null && seen && !sameGraph(graph, saved), [graph, saved, seen]);

  /** Save the graph when it changed. Rejects with the reason, which the editor also shows. */
  const save = useCallback(async () => {
    if (!graph || !dirty) return;
    try {
      const result = await api.saveEnvironmentGraph(projectId, toDraft(graph));
      const next = result.graph ? fromSaved(result.graph) : EMPTY_GRAPH;
      setGraph(next);
      setSaved(next);
      setVersion(result.graph?.version ?? null);
      setNotice(null);
    } catch (caught) {
      setError(failure(caught, 'The environments could not be saved.'));
      throw caught;
    }
  }, [api, projectId, graph, dirty]);

  /** The saved graph as YAML, to keep in the codebase. */
  const copyYaml = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(await api.environmentGraphYaml(projectId));
      return true;
    } catch (caught) {
      setError(failure(caught, 'The YAML could not be copied.'));
      return false;
    }
  }, [api, projectId]);

  const markSeen = useCallback(() => setSeen(true), []);

  return { graph, version, protectedBranches, suggestions, notice, loadError, error, dirty, change, applySuggestion, importFile, copyYaml, save, markSeen };
}
