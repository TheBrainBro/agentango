import { useCallback, useEffect, useRef, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { ApiProvider } from '../api/contracts';
import { isReady } from './providers';

type Options = {
  /** Whether the user is choosing a provider. */
  choosing: boolean;
  /** Both callbacks have to be stable. `usable` has the names of the providers that were ready in
   * some earlier check since the user started to choose. */
  onChecked: (usable: string[], after: ApiProvider[]) => void;
  /** Only without a list. A check that fails later keeps the previous one. */
  onError: (error: unknown) => void;
};

/** The providers of this computer. While the user chooses one and some are not ready, it checks them
 * again when the window gets the focus back, because signing in happens in the terminal. */
export function useProviders(api: Pick<AgentangoApi, 'providers'>, { choosing, onChecked, onError }: Options) {
  const [providers, setProviders] = useState<ApiProvider[]>([]);
  const known = useRef<ApiProvider[]>([]);
  const usable = useRef<string[]>([]);
  const checking = useRef(false);
  const checkAfter = useRef(false);

  const check = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    do {
      checkAfter.current = false;
      try {
        const available = await api.providers();
        const before = usable.current;
        known.current = available;
        usable.current = [...new Set([...before, ...readyNames(available)])];
        setProviders(available);
        onChecked(before, available);
      } catch (error: unknown) {
        if (known.current.length === 0) onError(error);
      }
    } while (checkAfter.current && !areAllReady(known.current));
    checking.current = false;
  }, [api, onChecked, onError]);

  useEffect(() => { void check(); }, [check]);

  useEffect(() => {
    if (choosing) usable.current = readyNames(known.current);
  }, [choosing]);

  const allReady = areAllReady(providers);
  useEffect(() => {
    if (!choosing || allReady) return;
    void check();
    const checkAgain = () => {
      // The check under way can have asked before the user signed in.
      if (checking.current) checkAfter.current = true;
      else void check();
    };
    window.addEventListener('focus', checkAgain);
    return () => window.removeEventListener('focus', checkAgain);
  }, [choosing, allReady, check]);

  return { providers, checkProviders: check };
}

function readyNames(providers: ApiProvider[]): string[] {
  return providers.filter(isReady).map((provider) => provider.name);
}

function areAllReady(providers: ApiProvider[]): boolean {
  return providers.length > 0 && providers.every(isReady);
}
