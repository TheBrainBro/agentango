import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StreamEvent } from '../runtime/contract';
import { FakeEventSource, runtimeEvent } from '../test/eventSource';
import { FakeSharedWorker } from '../test/sharedWorker';
import { AgentangoApi } from './client';
import { EventHub, RECONNECT_DELAY_MS, TAB_TIMEOUT_MS, type HubMessage, type HubPort } from './eventHub';
import { subscribeToEvents } from './eventStream';

/** A tab with its own cursors and what it received. */
function openTab(projectIds: string[], cursors: Record<string, number> = {}) {
  const received: string[] = [];
  const errors: string[] = [];
  const cursorMap = new Map(Object.entries(cursors));
  const subscription = subscribeToEvents(new AgentangoApi(), projectIds, cursorMap, (event: StreamEvent) => { received.push(`${event.projectId}:${event.projectSequence}`); }, (message) => { errors.push(message); });
  return { received, errors, cursors: cursorMap, close: subscription.close };
}

const sources = () => FakeEventSource.instances;
const live = () => sources().filter((source) => !source.closed);
const settle = () => vi.advanceTimersByTime(0);

describe('event stream shared between tabs', () => {
  let hub: EventHub;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.instances = [];
    FakeSharedWorker.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('SharedWorker', FakeSharedWorker);
    hub = new EventHub((cursors) => new AgentangoApi().streamUrl(cursors));
    FakeSharedWorker.hub = hub;
  });
  afterEach(() => {
    hub.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('follows the projects of several tabs with one connection, from the oldest cursor of each', () => {
    const first = openTab(['a', 'b'], { a: 4, b: 9 });
    const second = openTab(['b', 'c'], { b: 7, c: 2 });
    settle();

    expect(FakeSharedWorker.instances[0].options).toEqual({ type: 'module', name: 'agentango-events' });
    expect(live().map((source) => source.url)).toEqual(['/api/v1/events/stream/?after=a:4&after=b:7&after=c:2']);
    const [source] = live();
    for (const [projectId, sequence] of [['a', 5], ['b', 8], ['b', 9], ['b', 10], ['c', 3]] as const) source.emit(runtimeEvent(projectId, sequence));

    expect(first.received).toEqual(['a:5', 'b:10']);
    expect(second.received).toEqual(['b:8', 'b:9', 'b:10', 'c:3']);
  });

  it('starts again for a tab that comes behind, without repeating events to the others', () => {
    const first = openTab(['a']);
    settle();
    sources()[0].emit(runtimeEvent('a', 1));
    sources()[0].emit(runtimeEvent('a', 2));
    sources()[0].emit(runtimeEvent('a', 3));
    const second = openTab(['a'], { a: 1 });
    // The old connection must not move the position past the new tab before it closes.
    sources()[0].emit(runtimeEvent('a', 4));
    settle();

    expect(sources()[0].closed).toBe(true);
    expect(live().map((source) => source.url)).toEqual(['/api/v1/events/stream/?after=a:1']);
    for (const sequence of [2, 3, 4]) live()[0].emit(runtimeEvent('a', sequence));

    expect(first.received).toEqual(['a:1', 'a:2', 'a:3', 'a:4']);
    expect(second.received).toEqual(['a:2', 'a:3', 'a:4']);
  });

  it('keeps the connection for a tab that is up to date', () => {
    openTab(['a']);
    settle();
    sources()[0].emit(runtimeEvent('a', 5));
    openTab(['a'], { a: 5 });
    settle();

    expect(sources()).toHaveLength(1);
    expect(live()).toHaveLength(1);
  });

  it('reconnects once from the last event, and tells every tab', () => {
    const first = openTab(['a']);
    const second = openTab(['b']);
    settle();
    sources()[0].emit(runtimeEvent('a', 1));
    sources()[0].emit(runtimeEvent('b', 1));
    sources()[0].onerror?.();

    expect(first.errors).toHaveLength(1);
    expect(second.errors).toHaveLength(1);
    vi.advanceTimersByTime(RECONNECT_DELAY_MS);
    expect(sources()).toHaveLength(2);
    expect(sources()[1].url).toBe('/api/v1/events/stream/?after=a:1&after=b:1');
    sources()[1].emit(runtimeEvent('a', 2));

    expect(first.received).toEqual(['a:1', 'a:2']);
    expect(second.received).toEqual(['b:1']);
  });

  it('does not affect the other tabs when one is reloaded or closed', () => {
    const first = openTab(['a']);
    const second = openTab(['a']);
    settle();
    sources()[0].emit(runtimeEvent('a', 1));
    // A reload closes the tab and opens it again from the cursors that it loaded.
    second.close();
    const reloaded = openTab(['a'], { a: 1 });
    settle();
    sources()[0].emit(runtimeEvent('a', 2));

    expect(sources()).toHaveLength(1);
    expect(first.received).toEqual(['a:1', 'a:2']);
    expect(second.received).toEqual(['a:1']);
    expect(reloaded.received).toEqual(['a:2']);

    first.close();
    expect(live()).toHaveLength(1);
    reloaded.close();
    expect(live()).toHaveLength(0);
  });

  it('says that the tab closes when the browser hides it for good', () => {
    const tab = openTab(['a']);
    settle();
    dispatchEvent(new Event('pagehide'));

    expect(live()).toHaveLength(0);
    tab.close();
  });

  it('forgets a tab that stopped saying it is open, and follows it again when it does', () => {
    const silent: HubMessage[] = [];
    const port: HubPort = { postMessage: (message) => { silent.push(message); } };
    hub.receive(port, { type: 'subscribe', projectIds: ['z'], cursors: { z: 0 } });
    const tab = openTab(['a']);
    settle();
    expect(live()[0].url).toBe('/api/v1/events/stream/?after=z:0&after=a:0');

    vi.advanceTimersByTime(TAB_TIMEOUT_MS + 30_000);
    live()[0].emit(runtimeEvent('z', 1));
    expect(silent).toEqual([]);

    hub.receive(port, { type: 'ping', projectIds: ['z'], cursors: { z: 0 } });
    settle();
    live()[0].emit(runtimeEvent('z', 1));
    expect(silent).toHaveLength(1);
    expect(tab.received).toEqual([]);
  });

  it('does not use the worker in the desktop app, where WebKit can waste a processor core on it', () => {
    vi.stubGlobal('isTauri', true);
    const tab = openTab(['a'], { a: 3 });

    expect(FakeSharedWorker.instances).toEqual([]);
    expect(sources().map((source) => source.url)).toEqual(['/api/v1/events/stream/?after=a:3']);
    sources()[0].emit(runtimeEvent('a', 4));
    expect(tab.received).toEqual(['a:4']);
    tab.close();
    expect(sources()[0].closed).toBe(true);
  });

  it('follows the projects by itself when the worker cannot load', () => {
    const tab = openTab(['a'], { a: 3 });
    FakeSharedWorker.instances[0].onerror?.();

    expect(FakeSharedWorker.instances[0].port.closed).toBe(true);
    expect(sources().map((source) => source.url)).toEqual(['/api/v1/events/stream/?after=a:3']);
    sources()[0].emit(runtimeEvent('a', 4));
    expect(tab.received).toEqual(['a:4']);
    tab.close();
    expect(sources()[0].closed).toBe(true);
  });
});
