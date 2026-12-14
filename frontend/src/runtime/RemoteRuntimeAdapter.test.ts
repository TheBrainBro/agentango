import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentangoApi } from '../api/client';
import { FakeEventSource, runtimeEvent } from '../test/eventSource';
import { RemoteRuntimeAdapter } from './RemoteRuntimeAdapter';

describe('remote runtime subscriptions', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('continues from the last events when a project is created or deleted', () => {
    const received: string[] = [];
    const listener = vi.fn((event) => received.push(event.eventId));
    const adapter = new RemoteRuntimeAdapter(new AgentangoApi(), vi.fn());
    adapter.setCursor('a', 2);
    const unsubscribe = adapter.subscribe(['a'], listener);
    FakeEventSource.instances[0].emit(runtimeEvent('a', 3));
    unsubscribe();

    adapter.setCursor('b', 7);
    const unsubscribeBoth = adapter.subscribe(['a', 'b'], listener);
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(FakeEventSource.instances[1].url).toBe('/api/v1/events/stream/?after=a:3&after=b:7');
    FakeEventSource.instances[1].emit(runtimeEvent('b', 8));
    unsubscribeBoth();

    adapter.subscribe(['b'], listener);
    expect(FakeEventSource.instances[1].closed).toBe(true);
    expect(FakeEventSource.instances[2].url).toBe('/api/v1/events/stream/?after=b:8');
    expect(received).toEqual(['a-3', 'b-8']);
  });
});
