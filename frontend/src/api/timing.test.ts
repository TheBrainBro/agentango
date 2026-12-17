import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StreamEvent } from '../runtime/contract';
import { createTimingReporter } from './timing';

const event = (sentAt?: string): StreamEvent => ({
  schemaVersion: 1, eventId: 'e', sequence: 1, projectSequence: 7, occurredAt: '2026-01-01T00:00:00.000Z',
  projectId: 'project-1', agentId: 'agent-1', sessionId: 'session-1', origin: 'live', type: 'activity.reported', summary: 'Secret', sentAt,
});

describe('timing reporter', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date', 'requestAnimationFrame'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('reports when an event arrived and was painted, without its content', async () => {
    const send = vi.fn(async () => undefined);
    const report = createTimingReporter(send, 100);

    report(event('2026-01-01T00:00:00.950Z'));
    await vi.advanceTimersByTimeAsync(200);

    expect(send).toHaveBeenCalledOnce();
    const [[samples]] = send.mock.calls as unknown as [[Array<Record<string, unknown>>]];
    expect(samples).toEqual([expect.objectContaining({ projectId: 'project-1', projectSequence: 7, type: 'activity.reported', receivedMs: 50 })]);
    expect(samples[0].shownMs).toBeGreaterThanOrEqual(50);
    expect(JSON.stringify(samples)).not.toContain('Secret');
  });

  it('reports nothing when the backend is not measuring', async () => {
    const send = vi.fn(async () => undefined);
    createTimingReporter(send, 100)(event());
    await vi.advanceTimersByTimeAsync(200);

    expect(send).not.toHaveBeenCalled();
  });
});
