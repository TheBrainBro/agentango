import type { RuntimeEvent } from '../runtime/contract';
import type { AgentangoApi } from './client';

const RECONNECT_DELAY_MS = 2000;

/** Follows several projects through one connection, because the browser allows about 6 to the same
 * server. `cursors` has the last event received from each project, and moves with the stream. */
export function subscribeToEvents(api: AgentangoApi, projectIds: string[], cursors: Map<string, number>, onEvent: (event: RuntimeEvent) => void, onError: (message: string) => void): { close: () => void } {
  let source: EventSource;
  let reconnection: ReturnType<typeof setTimeout> | undefined;
  const cursorOf = (projectId: string) => cursors.get(projectId) ?? 0;
  function connect() {
    source = new EventSource(api.streamUrl(projectIds.map((projectId) => ({ projectId, after: cursorOf(projectId) }))));
    source.addEventListener('runtime-event', (message) => {
      const event = JSON.parse((message as MessageEvent<string>).data) as RuntimeEvent;
      // The stream sends the events of each project in order, so a number that is skipped belongs to
      // a deleted agent and there is nothing to ask for.
      if (event.projectSequence <= cursorOf(event.projectId)) return;
      cursors.set(event.projectId, event.projectSequence);
      onEvent(event);
    });
    source.onerror = () => {
      // The browser would reconnect with the first URL, whose cursors are old by now.
      source.close();
      clearTimeout(reconnection);
      reconnection = setTimeout(connect, RECONNECT_DELAY_MS);
      onError('Local event stream disconnected. Reconnecting...');
    };
  }
  connect();
  return { close: () => { clearTimeout(reconnection); source.close(); } };
}
