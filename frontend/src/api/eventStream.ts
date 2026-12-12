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
      if (candidate.projectSequence === cursor + 1) {
        cursor = candidate.projectSequence;
        events.push(candidate);
      }
    }
    if (event.projectSequence > cursor + 1) throw new Error('The event stream contains an unrecoverable gap.');
  }
  if (event.projectSequence === cursor + 1) {
    cursor = event.projectSequence;
    events.push(event);
  }
  return { cursor, events };
}

export function subscribeToProjectEvents(api: AgentangoApi, projectId: string, initialCursor: number, onEvent: (event: RuntimeEvent) => void, onError: (message: string) => void): { close: () => void } {
  let cursor = initialCursor;
  const source = new EventSource(api.streamUrl(projectId, cursor));
  const apply = async (event: RuntimeEvent) => {
    const result = await reconcileEvent(cursor, event, async (after) => (await api.events(projectId, after)).results);
    cursor = result.cursor;
    result.events.forEach(onEvent);
  };
  source.addEventListener('runtime-event', (message) => {
    void apply(JSON.parse((message as MessageEvent<string>).data) as RuntimeEvent).catch((error: unknown) => {
      onError(error instanceof Error ? error.message : 'Event replay failed.'); source.close();
    });
  });
  source.onerror = () => onError('Local event stream disconnected. Reconnecting...');
  return { close: () => source.close() };
}
