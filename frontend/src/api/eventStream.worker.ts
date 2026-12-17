import { AgentangoApi } from './client';
import { EventHub, type HubPort, type TabMessage } from './eventHub';

// The types of the project are the ones of a page, which do not know the scope of a shared worker.
type SharedWorkerScope = { onconnect: ((event: MessageEvent) => void) | null };

const api = new AgentangoApi();
const hub = new EventHub((cursors) => api.streamUrl(cursors));

(self as unknown as SharedWorkerScope).onconnect = (connection) => {
  const port = connection.ports[0];
  const tab: HubPort = { postMessage: (message) => port.postMessage(message) };
  port.onmessage = (message: MessageEvent<TabMessage>) => hub.receive(tab, message.data);
  port.start();
};
