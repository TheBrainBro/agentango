import type { StreamEvent } from '../runtime/contract';

export const RECONNECT_DELAY_MS = 2000;
/** Hidden tabs run their timers about once a minute, so a tab is forgotten only after missing a few. */
export const TAB_PING_MS = 20_000;
export const TAB_TIMEOUT_MS = 180_000;

/** What a tab follows: its projects, each one from the last event it has. */
export type Subscription = { projectIds: string[]; cursors: Record<string, number> };
export type TabMessage = ({ type: 'subscribe' } & Subscription) | ({ type: 'ping' } & Subscription) | { type: 'close' };
export type HubMessage = { type: 'event'; event: StreamEvent } | { type: 'error'; message: string };
export type HubPort = { postMessage: (message: HubMessage) => void };

type Tab = { projectIds: Set<string>; lastSeen: number };

/** Keeps one event stream for every tab of the browser, in a `SharedWorker`. The stream follows the
 * projects of all the tabs, and each tab receives the events of its own. Tabs skip the events they
 * already have, so the stream can start from the oldest position that any of them needs. */
export class EventHub {
  private tabs = new Map<HubPort, Tab>();
  /** Where the stream is for each project: the last event received, or where it started. */
  private positions = new Map<string, number>();
  private source: EventSource | undefined;
  private connection: ReturnType<typeof setTimeout> | undefined;
  private sweeper: ReturnType<typeof setInterval>;

  constructor(private streamUrl: (cursors: { projectId: string; after: number }[]) => string) {
    this.sweeper = setInterval(() => this.forgetSilentTabs(), TAB_PING_MS);
  }

  receive(port: HubPort, message: TabMessage): void {
    if (message.type === 'close') this.remove(port);
    else if (message.type === 'subscribe' || !this.tabs.has(port)) this.subscribe(port, message);
    else this.tabs.get(port)!.lastSeen = Date.now();
  }

  dispose(): void {
    clearInterval(this.sweeper);
    clearTimeout(this.connection);
    this.source?.close();
  }

  private subscribe(port: HubPort, { projectIds, cursors }: Subscription): void {
    this.tabs.set(port, { projectIds: new Set(projectIds), lastSeen: Date.now() });
    let behind = false;
    for (const projectId of projectIds) {
      const cursor = cursors[projectId] ?? 0;
      const position = this.positions.get(projectId);
      if (position === undefined || cursor < position) {
        // The stream has not sent this tab what it misses, so it starts again from there.
        this.positions.set(projectId, Math.min(position ?? cursor, cursor));
        behind = true;
      }
    }
    if (behind) {
      // Closed now, so that what it still sends does not move the positions past this tab.
      this.source?.close();
      this.source = undefined;
      this.connectSoon(0);
    } else if (!this.source && this.connection === undefined) {
      this.connectSoon(0);
    }
  }

  private remove(port: HubPort): void {
    this.tabs.delete(port);
    // A project that no tab follows stays in the stream until it reconnects: it does no harm, and a
    // tab that changes its projects closes and subscribes again at once.
    if (this.tabs.size > 0) return;
    clearTimeout(this.connection);
    this.connection = undefined;
    this.source?.close();
    this.source = undefined;
    this.positions.clear();
  }

  private forgetSilentTabs(): void {
    const oldest = Date.now() - TAB_TIMEOUT_MS;
    for (const [port, tab] of this.tabs) {
      if (tab.lastSeen < oldest) this.remove(port);
    }
  }

  /** Several tabs can subscribe at once, and they share one reconnection. */
  private connectSoon(delay: number): void {
    clearTimeout(this.connection);
    this.connection = setTimeout(() => this.connect(), delay);
  }

  private connect(): void {
    this.connection = undefined;
    this.source?.close();
    this.source = undefined;
    const followed = new Set([...this.tabs.values()].flatMap((tab) => [...tab.projectIds]));
    for (const projectId of [...this.positions.keys()]) {
      if (!followed.has(projectId)) this.positions.delete(projectId);
    }
    if (followed.size === 0) return;
    const source = new EventSource(this.streamUrl([...followed].map((projectId) => ({ projectId, after: this.positions.get(projectId) ?? 0 }))));
    this.source = source;
    source.addEventListener('runtime-event', (message) => {
      if (this.source !== source) return;
      const event = JSON.parse((message as MessageEvent<string>).data) as StreamEvent;
      if (event.projectSequence > (this.positions.get(event.projectId) ?? 0)) this.positions.set(event.projectId, event.projectSequence);
      for (const [port, tab] of this.tabs) {
        if (tab.projectIds.has(event.projectId)) port.postMessage({ type: 'event', event });
      }
    });
    source.onerror = () => {
      // The browser would reconnect with the first URL, whose positions are old by now.
      source.close();
      if (this.source !== source) return;
      this.source = undefined;
      this.connectSoon(RECONNECT_DELAY_MS);
      for (const port of this.tabs.keys()) port.postMessage({ type: 'error', message: 'Local event stream disconnected. Reconnecting...' });
    };
  }
}
