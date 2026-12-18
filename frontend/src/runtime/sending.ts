import { ApiError } from '../api/client';

/** Whether a message that failed certainly did not reach the backend: it failed before its request,
 * or the backend answered with an error. When the connection fails instead, the backend can have
 * received it, and then its event shows it: taking it back would invite the user to send it twice. */
export function sendWasRefused(error: unknown, requested: boolean): boolean {
  return !requested || error instanceof ApiError;
}

export const UNCERTAIN_SEND_MESSAGE = 'The connection failed while the message was being sent. It can still arrive: check the conversation before you send it again.';

export const UNCERTAIN_ANSWER_MESSAGE = 'The connection failed while your answer was being sent. If the agent did not get it, it asks again in a moment.';

export const UNCERTAIN_CHANGE_MESSAGE = 'The connection failed, so Agentango is not sure that this was done. It shows what Agentango has now.';

type OptimisticHandlers<T> = {
  done?: (value: T) => void;
  /** The backend said no, or never got it: what the interface showed has to be taken back. */
  refused: (error: unknown) => void;
  /** The connection failed: the backend can have done it, so only the backend can say. */
  uncertain: (error: unknown) => void;
};

/** Runs a request whose result the interface already shows, and tells apart a refusal, which
 * takes it back, from a lost answer, which can only be settled by asking the backend again. */
export async function settle<T>(request: () => Promise<T>, { done, refused, uncertain }: OptimisticHandlers<T>): Promise<void> {
  let value: T;
  try {
    value = await request();
  } catch (error: unknown) {
    if (sendWasRefused(error, true)) refused(error);
    else uncertain(error);
    return;
  }
  done?.(value);
}
