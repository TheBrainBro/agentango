import type { RuntimeEvent } from '../runtime/contract';
import type { AgentangoApi } from './client';

export async function reconcileEvent(
  cursor: number,
  event: RuntimeEvent,
  fetchMissing: (after: number) => Promise<RuntimeEvent[]>,
): Promise<{ cursor: number; events: RuntimeEvent[] }> {
  if (event.projectSequence <= cursor) return { cursor, events: [] };
  const events: RuntimeEvent[] = [];
  if (event.projectSequence > cursor + 1) {
    const missing = await fetchMissing(cursor);
    for (const candidate of missing) {
      if (candidate.projectSequence > cursor) {
        cursor = candidate.projectSequence;
        events.push(candidate);
      }
    }
  }
  if (event.projectSequence > cursor) {
    cursor = event.projectSequence;
    events.push(event);
  }
  return { cursor, events };
}

// EventSource.CLOSED: the browser gave up, for example because the backend was down and the proxy
// answered with an error. It only reconnects by itself after a network failure.
const STREAM_CLOSED = 2;
const RECONNECT_DELAY_MS = 2000;

export function subscribeToProjectEvents(api: AgentangoApi, projectId: string, initialCursor: number, onEvent: (event: RuntimeEvent) => void, onError: (message: string) => void): { close: () => void } {
  let cursor = initialCursor;
  let closed = false;
  let source: EventSource;
  let reconnection: ReturnType<typeof setTimeout> | undefined;
  // One at a time: two events that replay the same gap at once would deliver it twice.
  let queue = Promise.resolve();
  const close = () => { closed = true; clearTimeout(reconnection); source.close(); };
  const apply = async (event: RuntimeEvent) => {
    const result = await reconcileEvent(cursor, event, async (after) => (await api.events(projectId, after)).results);
    if (closed) return;
    cursor = result.cursor;
    result.events.forEach(onEvent);
  };
  const reconnect = () => {
    source.close();
    clearTimeout(reconnection);
    reconnection = setTimeout(connect, RECONNECT_DELAY_MS);
  };
  function connect() {
    source = new EventSource(api.streamUrl(projectId, cursor));
    source.addEventListener('runtime-event', (message) => {
      const event = JSON.parse((message as MessageEvent<string>).data) as RuntimeEvent;
      queue = queue.then(() => (closed ? undefined : apply(event))).catch((error: unknown) => {
        if (closed) return;
        onError(error instanceof Error ? error.message : 'Event replay failed.');
        reconnect();
      });
    });
    source.onerror = () => {
      if (closed) return;
      onError('Local event stream disconnected. Reconnecting...');
      if (source.readyState === STREAM_CLOSED) reconnect();
    };
  }
  connect();
  return { close };
}
