import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentangoApi } from '../api/client';
import type { RuntimeEvent } from './contract';
import { RemoteRuntimeAdapter } from './RemoteRuntimeAdapter';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onerror: (() => void) | null = null;
  closed = false;
  readyState = 1;
  private listeners: Array<(message: MessageEvent<string>) => void> = [];
  constructor() { FakeEventSource.instances.push(this); }
  addEventListener(_type: string, listener: (message: MessageEvent<string>) => void) { this.listeners.push(listener); }
  close() { this.closed = true; }
  emit(event: RuntimeEvent) { this.listeners.forEach((listener) => listener({ data: JSON.stringify(event) } as MessageEvent<string>)); }
}

function event(projectSequence: number): RuntimeEvent {
  return {
    schemaVersion: 1, eventId: `event-${projectSequence}`, sequence: projectSequence, projectSequence, occurredAt: '2026-12-12T00:00:00Z',
    projectId: 'project-1', agentId: 'agent-1', sessionId: 'session-1', origin: 'live', type: 'activity.reported', summary: `Event ${projectSequence}`,
  };
}

describe('remote runtime subscriptions', () => {
  // Replaying returns everything in the project after the requested cursor.
  const history = [1, 2, 3, 4, 5].map(event);
  const api = {
    events: async (_projectId: string, cursor: number) => ({
      results: history.filter((item) => item.projectSequence > cursor),
      nextCursor: 5,
    }),
    streamUrl: () => '/stream',
  } as unknown as AgentangoApi;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('delivers each event once when two arrive while a gap is replayed', async () => {
    const received: number[] = [];
    new RemoteRuntimeAdapter(api, vi.fn()).subscribe('project-1', (item) => received.push(item.projectSequence));

    FakeEventSource.instances[0].emit(event(4));
    FakeEventSource.instances[0].emit(event(5));
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    expect(received).toEqual([1, 2, 3, 4, 5]);
  });

  it('continues from the last event when it subscribes again', async () => {
    const received: number[] = [];
    const adapter = new RemoteRuntimeAdapter(api, vi.fn());
    adapter.setCursor('project-1', 2);
    const unsubscribe = adapter.subscribe('project-1', (item) => received.push(item.projectSequence));
    FakeEventSource.instances[0].emit(event(3));
    await vi.waitFor(() => expect(received).toEqual([3]));
    unsubscribe();

    adapter.subscribe('project-1', (item) => received.push(item.projectSequence));
    FakeEventSource.instances[1].emit(event(5));
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(received).toEqual([3, 4, 5]);
  });

  it('opens a new stream when the browser gives up on the old one', () => {
    vi.useFakeTimers();
    try {
      const unsubscribe = new RemoteRuntimeAdapter(api, vi.fn()).subscribe('project-1', vi.fn());
      const [first] = FakeEventSource.instances;

      // A network failure: the browser reconnects by itself.
      first.readyState = 0;
      first.onerror?.();
      vi.runAllTimers();
      expect(FakeEventSource.instances).toHaveLength(1);

      first.readyState = 2;
      first.onerror?.();
      vi.runAllTimers();
      expect(FakeEventSource.instances).toHaveLength(2);

      FakeEventSource.instances[1].readyState = 2;
      FakeEventSource.instances[1].onerror?.();
      unsubscribe();
      vi.runAllTimers();
      expect(FakeEventSource.instances).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
