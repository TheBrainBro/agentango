import { useCallback, useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { BrainBroCheck, BrainBroConnection } from '../api/contracts';

export type BrainBroApi = Pick<AgentangoApi, 'brainbro' | 'saveBrainbro' | 'deleteBrainbro' | 'checkBrainbro'>;
export type BrainBroSettings = ReturnType<typeof useBrainBroSettings>;

/** What the last check found: the tools, or why BrainBro cannot be used. */
export type BrainBroCheckState = { kind: 'checking' } | { kind: 'ok'; result: BrainBroCheck } | { kind: 'failed'; message: string };

function failure(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * The BrainBro of Agentango while Settings is open. The token is only sent, never read back: an empty field keeps
 * the saved one.
 */
export function useBrainBroSettings(api: BrainBroApi) {
  const [saved, setSaved] = useState<BrainBroConnection | null>(null);
  const [url, setUrlValue] = useState('');
  const [token, setTokenValue] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<BrainBroCheckState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.brainbro()
      .then((connection) => {
        if (!active) return;
        setSaved(connection);
        setUrlValue(connection.url);
      })
      .catch((caught: unknown) => { if (active) setLoadError(failure(caught, 'The BrainBro settings could not be loaded.')); });
    return () => { active = false; };
  }, [api]);

  const setUrl = useCallback((value: string) => { setUrlValue(value); setError(null); setCheck(null); }, []);
  const setToken = useCallback((value: string) => { setTokenValue(value); setError(null); setCheck(null); }, []);

  const trimmedUrl = url.trim();
  const trimmedToken = token.trim();
  const dirty = saved !== null && (trimmedToken !== '' || trimmedUrl !== saved.url);

  const save = useCallback(async () => {
    if (!trimmedUrl) {
      setError('Enter the address of BrainBro.');
      return;
    }
    setBusy(true);
    try {
      const next = await api.saveBrainbro(trimmedToken ? { url: trimmedUrl, token: trimmedToken } : { url: trimmedUrl });
      setSaved(next);
      setUrlValue(next.url);
      setTokenValue('');
      setError(null);
    } catch (caught) {
      setError(failure(caught, 'BrainBro could not be saved.'));
    } finally {
      setBusy(false);
    }
  }, [api, trimmedToken, trimmedUrl]);

  const runCheck = useCallback(async () => {
    setCheck({ kind: 'checking' });
    try {
      const input = { ...(trimmedUrl ? { url: trimmedUrl } : {}), ...(trimmedToken ? { token: trimmedToken } : {}) };
      setCheck({ kind: 'ok', result: await api.checkBrainbro(input) });
    } catch (caught) {
      setCheck({ kind: 'failed', message: failure(caught, 'BrainBro could not be checked.') });
    }
  }, [api, trimmedToken, trimmedUrl]);

  const disconnect = useCallback(async () => {
    setBusy(true);
    try {
      await api.deleteBrainbro();
      setSaved({ connected: false, url: '', hasToken: false, updatedAt: null });
      setUrlValue('');
      setTokenValue('');
      setCheck(null);
      setError(null);
    } catch (caught) {
      setError(failure(caught, 'BrainBro could not be disconnected.'));
    } finally {
      setBusy(false);
    }
  }, [api]);

  return { saved, url, token, setUrl, setToken, dirty, save, check, runCheck, disconnect, busy, loadError, error };
}
