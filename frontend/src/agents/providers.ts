import type { ApiProvider } from '../api/contracts';

/** Whether an agent can start with it now. */
export function isReady(provider: ApiProvider): boolean {
  return provider.available && provider.authenticated;
}
