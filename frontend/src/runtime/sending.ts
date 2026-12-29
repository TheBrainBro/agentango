import { ApiError } from '../api/client';

/** Whether a request that failed certainly did nothing: it failed before it was made, or the
 * backend refused it (4xx). When the connection fails, or the backend fails itself (5xx), the change
 * can have been done: taking it back would show something false and invite the user to repeat it. */
export function sendWasRefused(error: unknown, requested: boolean): boolean {
  return !requested || (error instanceof ApiError && error.status >= 400 && error.status < 500);
}

/** A request that failed after it was made, and certainly did nothing. */
export function isRefusal(error: unknown): boolean {
  return sendWasRefused(error, true);
}

export const UNCERTAIN_SEND_MESSAGE = 'The connection failed while the message was being sent. It can still arrive: check the conversation before you send it again.';

export const UNCERTAIN_ANSWER_MESSAGE = 'Agentango is not sure that your answer arrived. It checks, and shows the request again only if it still waits.';

export const UNCERTAIN_CHANGE_MESSAGE = 'Agentango is not sure that this was done. It checks, and shows what it really has.';

type OptimisticHandlers<T> = {
  done?: (value: T) => void;
  /** The backend said no, or never got it: what the interface showed has to be taken back. */
  refused: (error: unknown) => void;
  /** The connection or the backend failed: it can have been done, so only the backend can say. */
  uncertain: (error: unknown) => void;
};

/** Runs a request whose result the interface already shows, and tells apart a refusal, which
 * takes it back, from a lost answer, which can only be settled by asking the backend again. */
export async function settle<T>(request: () => Promise<T>, { done, refused, uncertain }: OptimisticHandlers<T>): Promise<void> {
  let value: T;
  try {
    value = await request();
  } catch (error: unknown) {
    if (isRefusal(error)) refused(error);
    else uncertain(error);
    return;
  }
  done?.(value);
}

export const RECHECK_EVERY_MS = 5_000;
export const RECHECK_ATTEMPTS = 6;

/** Asks until the backend answers, a few times, after a request whose result is not known.
 * Resolves to `null` when it never did: then nothing is taken back on a guess. */
export async function askAgain<T>(read: () => Promise<T>, { attempts = RECHECK_ATTEMPTS, everyMs = RECHECK_EVERY_MS, wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) } = {}): Promise<T | null> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await wait(everyMs);
    try {
      return await read();
    } catch {
      // It tries again.
    }
  }
  return null;
}
