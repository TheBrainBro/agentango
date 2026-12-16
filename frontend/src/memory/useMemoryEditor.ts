import { useCallback, useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { BrainBroCheck, BrainBroConnection } from '../api/contracts';

export type MemoryApi = Pick<AgentangoApi, 'brainbro' | 'saveBrainbro' | 'deleteBrainbro' | 'checkBrainbro'>;
export type MemoryEditor = ReturnType<typeof useMemoryEditor>;

/** What the last check found: the tools, or why BrainBro cannot be used. */
export type MemoryCheck = { kind: 'checking' } | { kind: 'ok'; result: BrainBroCheck } | { kind: 'failed'; message: string };

function failure(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * The BrainBro of a project while its dialog is open. The token is only sent, never read back: an empty field keeps
 * the saved one.
 */
export function useMemoryEditor(api: MemoryApi, projectId: string) {
  const [saved, setSaved] = useState<BrainBroConnection | null>(null);
  const [url, setUrlValue] = useState('');
  const [token, setTokenValue] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<MemoryCheck | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => {
    let active = true;
    api.brainbro(projectId)
      .then((connection) => {
        if (!active) return;
        setSaved(connection);
        setUrlValue(connection.url);
      })
      .catch((caught: unknown) => { if (active) setLoadError(failure(caught, 'The memory settings could not be loaded.')); });
    return () => { active = false; };
  }, [api, projectId]);

  const setUrl = useCallback((value: string) => { setUrlValue(value); setError(null); setCheck(null); }, []);
  const setToken = useCallback((value: string) => { setTokenValue(value); setError(null); setCheck(null); }, []);

  const trimmedUrl = url.trim();
  const trimmedToken = token.trim();
  const dirty = saved !== null && (trimmedToken !== '' || trimmedUrl !== saved.url);

  /** Save what changed. Rejects, with the reason in `error`, when it cannot be saved. */
  const save = useCallback(async () => {
    if (!dirty) return;
    if (!trimmedUrl) {
      setError('Enter the address of BrainBro, or disconnect it.');
      throw new Error('Missing address');
    }
    try {
      const next = await api.saveBrainbro(projectId, trimmedToken ? { url: trimmedUrl, token: trimmedToken } : { url: trimmedUrl });
      setSaved(next);
      setUrlValue(next.url);
      setTokenValue('');
      setError(null);
    } catch (caught) {
      setError(failure(caught, 'The memory settings could not be saved.'));
      throw caught;
    }
  }, [api, dirty, projectId, trimmedToken, trimmedUrl]);

  const runCheck = useCallback(async () => {
    setCheck({ kind: 'checking' });
    try {
      const input = { ...(trimmedUrl ? { url: trimmedUrl } : {}), ...(trimmedToken ? { token: trimmedToken } : {}) };
      setCheck({ kind: 'ok', result: await api.checkBrainbro(projectId, input) });
    } catch (caught) {
      setCheck({ kind: 'failed', message: failure(caught, 'BrainBro could not be checked.') });
    }
  }, [api, projectId, trimmedToken, trimmedUrl]);

  const disconnect = useCallback(async () => {
    setDisconnecting(true);
    try {
      await api.deleteBrainbro(projectId);
      setSaved({ connected: false, url: '', hasToken: false, updatedAt: null });
      setUrlValue('');
      setTokenValue('');
      setCheck(null);
      setError(null);
    } catch (caught) {
      setError(failure(caught, 'BrainBro could not be disconnected.'));
    } finally {
      setDisconnecting(false);
    }
  }, [api, projectId]);

  return { saved, url, token, setUrl, setToken, dirty, save, check, runCheck, disconnect, disconnecting, loadError, error };
}
