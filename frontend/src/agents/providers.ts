import type { ApiProvider } from '../api/contracts';

/** Whether an agent can start with it now. */
export function isReady(provider: ApiProvider): boolean {
  return provider.available && provider.authenticated;
}

/** The provider to have selected after a check. One that could be used (`usable`) stays, even if it
 * no longer can: its card says why, and changing it would also lose the model. */
export function selectedAfterCheck(selected: string, usable: string[], after: ApiProvider[]): string {
  const ready = after.filter(isReady);
  if (usable.includes(selected) || ready.some((provider) => provider.name === selected)) return selected;
  return ready[0]?.name ?? selected;
}
