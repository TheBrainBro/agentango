import { useCallback, useEffect, useRef, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { BrainBroCheck, BrainBroConnection } from '../api/contracts';
import { openInBrowser } from '../desktop/links';
import { inDesktopApp } from '../notifications/desktop';

export type BrainBroApi = Pick<AgentangoApi, 'brainbro' | 'saveBrainbro' | 'deleteBrainbro' | 'checkBrainbro' | 'signInBrainbro'>;
export type BrainBroSettings = ReturnType<typeof useBrainBroSettings>;

/** What the last check found: the tools, or why BrainBro cannot be used. */
export type BrainBroCheckState = { kind: 'checking' } | { kind: 'ok'; result: BrainBroCheck } | { kind: 'failed'; message: string };
/** How Agentango connects: by signing in with BrainBro, or with a personal token. */
export type BrainBroMode = 'oauth' | 'token';

const DISCONNECTED: BrainBroConnection = { connected: false, url: '', auth: null, hasToken: false, signedOut: false, updatedAt: null };
// How often Settings asks whether the sign-in in the other tab finished.
const SIGN_IN_POLL_MS = 2000;

function failure(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** Whether `next` is a sign-in that finished after `before`. */
function signedIn(before: BrainBroConnection | null, next: BrainBroConnection): boolean {
  return next.auth === 'oauth' && !next.signedOut && (before?.auth !== 'oauth' || before.signedOut || next.updatedAt !== before.updatedAt);
}

/**
 * The BrainBro of Agentango while Settings is open. Tokens are only sent, never read back: an empty field keeps the
 * saved personal token. Signing in happens in a tab of BrainBro, which sends the browser back to the backend; Settings
 * notices it when the user comes back.
 */
export function useBrainBroSettings(api: BrainBroApi) {
  const [saved, setSaved] = useState<BrainBroConnection | null>(null);
  const [mode, setModeValue] = useState<BrainBroMode>('oauth');
  const [url, setUrlValue] = useState('');
  const [token, setTokenValue] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [check, setCheck] = useState<BrainBroCheckState | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const savedRef = useRef<BrainBroConnection | null>(null);
  savedRef.current = saved;

  useEffect(() => {
    let active = true;
    api.brainbro()
      .then((connection) => {
        if (!active) return;
        setSaved(connection);
        setUrlValue(connection.url);
        setModeValue(connection.auth === 'token' ? 'token' : 'oauth');
      })
      .catch((caught: unknown) => { if (active) setLoadError(failure(caught, 'The BrainBro settings could not be loaded.')); });
    return () => { active = false; };
  }, [api]);

  // While BrainBro is open in another tab, look for the end of the sign-in.
  useEffect(() => {
    if (!waiting) return;
    let active = true;
    const look = () => {
      api.brainbro()
        .then((connection) => {
          if (!active || !signedIn(savedRef.current, connection)) return;
          setSaved(connection);
          setUrlValue(connection.url);
          setWaiting(false);
          setNotice('Signed in. Your agents now use BrainBro as memory.');
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(look, SIGN_IN_POLL_MS);
    window.addEventListener('focus', look);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', look);
    };
  }, [api, waiting]);

  const clearMessages = () => { setError(null); setCheck(null); setNotice(null); };
  const setUrl = useCallback((value: string) => { setUrlValue(value); clearMessages(); }, []);
  const setToken = useCallback((value: string) => { setTokenValue(value); clearMessages(); }, []);
  const setMode = useCallback((value: BrainBroMode) => { setModeValue(value); setTokenValue(''); clearMessages(); }, []);

  const trimmedUrl = url.trim();
  const trimmedToken = token.trim();
  const savedToken = saved?.auth === 'token' && saved.hasToken;
  const dirty = saved !== null && (trimmedToken !== '' || (savedToken && trimmedUrl !== saved.url));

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

  const signIn = useCallback(async () => {
    if (!trimmedUrl) {
      setError('Enter the address of BrainBro.');
      return;
    }
    clearMessages();
    // The desktop app opens no tabs: the sign-in goes to the default browser.
    const desktop = inDesktopApp();
    // Opened now, while the click still counts, or the browser blocks it.
    const tab = desktop ? null : window.open('', '_blank');
    setBusy(true);
    try {
      const address = await api.signInBrainbro(trimmedUrl);
      if (desktop) {
        openInBrowser(address);
      } else if (tab) {
        tab.opener = null;
        tab.location.href = address;
      } else {
        window.location.assign(address);
      }
      setWaiting(true);
    } catch (caught) {
      tab?.close();
      setError(failure(caught, 'The sign-in with BrainBro could not start.'));
    } finally {
      setBusy(false);
    }
  }, [api, trimmedUrl]);

  const runCheck = useCallback(async () => {
    setCheck({ kind: 'checking' });
    try {
      const input = { ...(trimmedUrl ? { url: trimmedUrl } : {}), ...(mode === 'token' && trimmedToken ? { token: trimmedToken } : {}) };
      setCheck({ kind: 'ok', result: await api.checkBrainbro(input) });
    } catch (caught) {
      setCheck({ kind: 'failed', message: failure(caught, 'BrainBro could not be checked.') });
    }
  }, [api, mode, trimmedToken, trimmedUrl]);

  const disconnect = useCallback(async () => {
    const signedInBefore = saved?.auth === 'oauth';
    setBusy(true);
    try {
      const { revoked } = await api.deleteBrainbro();
      setSaved(DISCONNECTED);
      setUrlValue('');
      setTokenValue('');
      setCheck(null);
      setError(null);
      setWaiting(false);
      setNotice(signedInBefore && !revoked ? 'Disconnected. To remove Agentango from BrainBro too, disconnect it in BrainBro under Connected apps.' : null);
    } catch (caught) {
      setError(failure(caught, 'BrainBro could not be disconnected.'));
    } finally {
      setBusy(false);
    }
  }, [api, saved]);

  return { saved, mode, setMode, url, token, setUrl, setToken, dirty, save, signIn, waiting, check, runCheck, disconnect, busy, loadError, error, notice };
}
