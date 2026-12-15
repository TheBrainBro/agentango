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

describe('remote runtime messages', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the images of a message as a form, and the text alone as JSON', async () => {
    const fetch = vi.fn(async (path: string) => new Response(path.endsWith('/csrf/') ? JSON.stringify({ csrfToken: 'token' }) : null, { status: path.endsWith('/csrf/') ? 200 : 202 }));
    vi.stubGlobal('fetch', fetch);
    const adapter = new RemoteRuntimeAdapter(new AgentangoApi(), vi.fn());
    const image = new File(['png'], 'screen.png', { type: 'image/png' });

    await adapter.send({ projectId: 'p', agentId: 'a', sessionId: 's', commandId: 'c1', instruction: 'Look', attachments: [image] });
    await adapter.send({ projectId: 'p', agentId: 'a', sessionId: 's', commandId: 'c2', instruction: 'Only text' });

    const [, withImages] = fetch.mock.calls[1] as unknown as [string, RequestInit];
    const form = withImages.body as FormData;
    expect(form.get('instruction')).toBe('Look');
    expect(form.get('commandId')).toBe('c1');
    expect(form.getAll('attachments')).toEqual([image]);
    expect(withImages.headers).toEqual({ 'X-CSRFToken': 'token' });
    const [, textOnly] = fetch.mock.calls[2] as unknown as [string, RequestInit];
    expect(JSON.parse(textOnly.body as string)).toEqual({ instruction: 'Only text', commandId: 'c2' });
  });
});
