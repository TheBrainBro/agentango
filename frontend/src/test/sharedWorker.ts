import type { EventHub, HubMessage, HubPort, TabMessage } from '../api/eventHub';

/** A port of a tab, joined to the hub in the same thread. Messages arrive at once. */
class FakePort {
  onmessage: ((message: MessageEvent<HubMessage>) => void) | null = null;
  closed = false;
  readonly tab: HubPort = { postMessage: (message) => { if (!this.closed) this.onmessage?.({ data: message } as MessageEvent<HubMessage>); } };
  constructor(private hub: EventHub) {}
  postMessage(message: TabMessage) { if (!this.closed) this.hub.receive(this.tab, message); }
  start() {}
  close() { this.closed = true; }
}

/** Every instance is a tab connected to the same `hub`, as with the worker of the browser. */
export class FakeSharedWorker {
  static hub: EventHub;
  static instances: FakeSharedWorker[] = [];
  onerror: (() => void) | null = null;
  readonly port = new FakePort(FakeSharedWorker.hub);
  constructor(public url: URL, public options: WorkerOptions) { FakeSharedWorker.instances.push(this); }
}
