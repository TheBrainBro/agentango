import type { StreamEvent } from '../runtime/contract';
import type { TimingSample } from './client';

export const TIMING_FLUSH_MS = 2000;

/** Measures, for the events that the backend sends with `sentAt` (only with `AGENTANGO_TIMING=1`),
 * when this tab received them and when it painted them, and reports it in batches to the backend,
 * which logs it. The desktop app has no console to read it in. */
export function createTimingReporter(send: (samples: TimingSample[]) => Promise<void>, flushMs = TIMING_FLUSH_MS): (event: StreamEvent) => void {
  const pending: TimingSample[] = [];
  let flush: ReturnType<typeof setTimeout> | undefined;
  return (event) => {
    if (!event.sentAt) return;
    const sent = Date.parse(event.sentAt);
    const receivedMs = Date.now() - sent;
    // The frame after the one that React renders the event in: by then it is painted.
    requestAnimationFrame(() => setTimeout(() => {
      pending.push({ projectId: event.projectId, projectSequence: event.projectSequence, type: event.type, receivedMs, shownMs: Date.now() - sent });
      flush ??= setTimeout(() => {
        flush = undefined;
        // A measurement that is lost does not matter.
        void send(pending.splice(0)).catch(() => undefined);
      }, flushMs);
    }, 0));
  };
}
