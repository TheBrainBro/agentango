import { inDesktopApp } from '../notifications/desktop';
import type { StreamEvent } from '../runtime/contract';
import type { AgentangoApi } from './client';
import { RECONNECT_DELAY_MS, TAB_PING_MS, type HubMessage, type TabMessage } from './eventHub';

type Subscription = { close: () => void };

/** Follows several projects. The tabs of the browser share one connection through a `SharedWorker`,
 * because the browser allows about 6 to the same server for all of them. Without one, the tab opens
 * its own. The desktop app has a single window, so it opens its own too: WebKit can fail there to keep
 * the process of the worker active, and tries again hundreds of times per second, which uses more than
 * a whole processor core. `cursors` has the last event received from each project, and moves with the
 * stream. */
export function subscribeToEvents(api: AgentangoApi, projectIds: string[], cursors: Map<string, number>, onEvent: (event: StreamEvent) => void, onError: (message: string) => void): Subscription {
  if (inDesktopApp() || typeof SharedWorker === 'undefined') return subscribeDirectly(api, projectIds, cursors, onEvent, onError);
  let worker: SharedWorker;
  try {
    worker = new SharedWorker(new URL('./eventStream.worker.ts', import.meta.url), { type: 'module', name: 'agentango-events' });
  } catch {
    return subscribeDirectly(api, projectIds, cursors, onEvent, onError);
  }
  return subscribeThroughWorker(worker, () => subscribeDirectly(api, projectIds, cursors, onEvent, onError), projectIds, cursors, onEvent, onError);
}

/** Receives each event once: the stream sends the events of each project in order, and starts again
 * from older positions when another tab needs them. A number that is skipped belongs to a deleted
 * agent, and there is nothing to ask for. */
function accept(cursors: Map<string, number>, event: StreamEvent): boolean {
  if (event.projectSequence <= (cursors.get(event.projectId) ?? 0)) return false;
  cursors.set(event.projectId, event.projectSequence);
  return true;
}

function subscribeThroughWorker(worker: SharedWorker, fallback: () => Subscription, projectIds: string[], cursors: Map<string, number>, onEvent: (event: StreamEvent) => void, onError: (message: string) => void): Subscription {
  const port = worker.port;
  let direct: Subscription | undefined;
  const send = (type: 'subscribe' | 'ping') => {
    const message: TabMessage = { type, projectIds, cursors: Object.fromEntries(projectIds.map((projectId) => [projectId, cursors.get(projectId) ?? 0])) };
    port.postMessage(message);
  };
  port.onmessage = (message: MessageEvent<HubMessage>) => {
    const data = message.data;
    if (data.type === 'error') onError(data.message);
    else if (projectIds.includes(data.event.projectId) && accept(cursors, data.event)) onEvent(data.event);
  };
  // The worker could not load: this tab follows its projects by itself.
  worker.onerror = () => {
    stop();
    direct ??= fallback();
  };
  // The worker cannot know that a tab was closed, so the tab says it, and says that it is still open
  // in case it could not. A tab that the worker forgot, for example one that the browser froze and
  // restored, is followed again from its cursors.
  const ping = setInterval(() => send('ping'), TAB_PING_MS);
  const onPageHide = () => port.postMessage({ type: 'close' } satisfies TabMessage);
  const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) send('subscribe'); };
  addEventListener('pagehide', onPageHide);
  addEventListener('pageshow', onPageShow);
  function stop() {
    clearInterval(ping);
    removeEventListener('pagehide', onPageHide);
    removeEventListener('pageshow', onPageShow);
    port.postMessage({ type: 'close' } satisfies TabMessage);
    port.onmessage = null;
    port.close();
  }
  port.start();
  send('subscribe');
  return { close: () => { if (direct) direct.close(); else stop(); } };
}

function subscribeDirectly(api: AgentangoApi, projectIds: string[], cursors: Map<string, number>, onEvent: (event: StreamEvent) => void, onError: (message: string) => void): Subscription {
  let source: EventSource;
  let reconnection: ReturnType<typeof setTimeout> | undefined;
  const cursorOf = (projectId: string) => cursors.get(projectId) ?? 0;
  function connect() {
    source = new EventSource(api.streamUrl(projectIds.map((projectId) => ({ projectId, after: cursorOf(projectId) }))));
    source.addEventListener('runtime-event', (message) => {
      const event = JSON.parse((message as MessageEvent<string>).data) as StreamEvent;
      if (accept(cursors, event)) onEvent(event);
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
