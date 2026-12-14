import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RuntimeEvent } from '../runtime/contract';
import { FakeEventSource, runtimeEvent } from '../test/eventSource';
import { AgentangoApi } from './client';
import { subscribeToEvents } from './eventStream';

describe('event stream', () => {
  let received: string[];
  let cursors: Map<string, number>;
  const onError = vi.fn();
  const onEvent = (event: RuntimeEvent) => { received.push(`${event.projectId}:${event.projectSequence}`); };
  const subscribe = (...projectIds: string[]) => subscribeToEvents(new AgentangoApi(), projectIds, cursors, onEvent, onError);

  beforeEach(() => {
    received = [];
    cursors = new Map();
    onError.mockClear();
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens one connection for every project, each one from its cursor', () => {
    cursors.set('a', 4).set('b', 9);
    subscribe('a', 'b', 'c');

    expect(FakeEventSource.instances.map((source) => source.url)).toEqual(['/api/v1/events/stream/?after=a:4&after=b:9&after=c:0']);
  });

  it('keeps the order of each project apart and skips what was already received', () => {
    cursors.set('a', 4);
    subscribe('a', 'b');
    const [source] = FakeEventSource.instances;
    source.emit(runtimeEvent('a', 4));
    source.emit(runtimeEvent('b', 1));
    source.emit(runtimeEvent('a', 5));
    source.emit(runtimeEvent('b', 1));
    source.emit(runtimeEvent('b', 2));

    expect(received).toEqual(['b:1', 'a:5', 'b:2']);
  });

  it('continues across the gap that a deleted agent leaves', () => {
    cursors.set('a', 1);
    subscribe('a');
    FakeEventSource.instances[0].emit(runtimeEvent('a', 900));
    FakeEventSource.instances[0].emit(runtimeEvent('a', 901));

    expect(received).toEqual(['a:900', 'a:901']);
  });

  it('reconnects from the last event of each project, not from the first URL', () => {
    subscribe('a', 'b');
    const [first] = FakeEventSource.instances;
    first.emit(runtimeEvent('a', 1));
    first.emit(runtimeEvent('a', 2));
    first.emit(runtimeEvent('b', 1));
    first.onerror?.();

    // The browser must not reconnect by itself at the same time.
    expect(first.closed).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1].url).toBe('/api/v1/events/stream/?after=a:2&after=b:1');

    FakeEventSource.instances[1].emit(runtimeEvent('b', 2));
    expect(received).toEqual(['a:1', 'a:2', 'b:1', 'b:2']);
  });

  it('does not reconnect once it is closed', () => {
    const { close } = subscribe('a');
    FakeEventSource.instances[0].onerror?.();
    close();
    vi.runAllTimers();

    expect(FakeEventSource.instances).toHaveLength(1);
  });
});
