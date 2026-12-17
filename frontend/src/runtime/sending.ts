import { ApiError } from '../api/client';

/** Whether a message that failed certainly did not reach the backend: it failed before its request,
 * or the backend answered with an error. When the connection fails instead, the backend can have
 * received it, and then its event shows it: taking it back would invite the user to send it twice. */
export function sendWasRefused(error: unknown, requested: boolean): boolean {
  return !requested || error instanceof ApiError;
}

export const UNCERTAIN_SEND_MESSAGE = 'The connection failed while the message was being sent. It can still arrive: check the conversation before you send it again.';
