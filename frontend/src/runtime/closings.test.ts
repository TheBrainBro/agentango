import { afterEach, describe, expect, it, vi } from 'vitest';

import type { StreamEvent } from './contract';
import { SessionClosings } from './closings';

const ended = (sessionId: string, status: 'cancelled' | 'running'): StreamEvent => ({
  schemaVersion: 1, eventId: 'event-1', sequence: 2, projectSequence: 2, occurredAt: '2026-01-01T00:00:00.000Z',
  projectId: 'project-1', agentId: 'agent-1', sessionId, origin: 'live', type: 'session.status_changed', status,
});

const open = async () => true;

describe('a conversation that closes while the next message is sent', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('holds the first message of the next conversation until the backend closed the last one', async () => {
    const closings = new SessionClosings(30_000);
    closings.begin('agent-1', 'session-1');
    const started = vi.fn();
    const waiting = closings.closed('agent-1', open).then(started);

    await Promise.resolve();
    closings.follow(ended('session-1', 'running'));
    closings.follow(ended('session-2', 'cancelled'));
    await Promise.resolve();
    expect(started).not.toHaveBeenCalled();

    closings.follow(ended('session-1', 'cancelled'));
    await waiting;
    expect(started).toHaveBeenCalledOnce();
  });

  it('lets it go at once when nothing closes, or the backend refused to close', async () => {
    const closings = new SessionClosings(30_000);
    await closings.closed('agent-1', open);
    closings.begin('agent-1', 'session-1');
    closings.end('session-1');
    await closings.closed('agent-1', open);
  });

  it('keeps waiting while the backend says that the conversation is still open', async () => {
    vi.useFakeTimers();
    const closings = new SessionClosings(30_000);
    closings.begin('agent-1', 'session-1');
    const stillOpen = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const started = vi.fn();
    const waiting = closings.closed('agent-1', stillOpen).then(started);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(stillOpen).toHaveBeenCalledExactlyOnceWith('session-1');
    expect(started).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(30_000);
    await waiting;
    expect(stillOpen).toHaveBeenCalledTimes(2);
    expect(started).toHaveBeenCalledOnce();
    // A later message does not wait again.
    await closings.closed('agent-1', stillOpen);
    expect(stillOpen).toHaveBeenCalledTimes(2);
  });

  it('stops waiting when the backend does not answer, or after a few rounds', async () => {
    vi.useFakeTimers();
    const closings = new SessionClosings(30_000);
    closings.begin('agent-1', 'session-1');
    const unknown = closings.closed('agent-1', async () => null);
    await vi.advanceTimersByTimeAsync(30_000);
    await unknown;

    closings.begin('agent-1', 'session-1');
    const stuck = vi.fn(open);
    const waiting = closings.closed('agent-1', stuck, 3);
    await vi.advanceTimersByTimeAsync(90_000);
    await waiting;
    expect(stuck).toHaveBeenCalledTimes(3);
  });
});
