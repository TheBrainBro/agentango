import { describe, expect, it } from 'vitest';

import type { RuntimeEvent } from '../runtime/contract';
import { reconcileEvent } from './eventStream';

function event(projectSequence: number): RuntimeEvent {
  return {
    schemaVersion: 1,
    eventId: `event-${projectSequence}`,
    sequence: projectSequence,
    projectSequence,
    occurredAt: '2026-12-12T00:00:00Z',
    projectId: 'project-1',
    agentId: 'agent-1',
    sessionId: 'session-1',
    origin: 'simulated',
    type: 'activity.reported',
    summary: `Event ${projectSequence}`,
  };
}

describe('event stream reconciliation', () => {
  it('deduplicates events already included in the cursor', async () => {
    await expect(reconcileEvent(4, event(4), async () => [])).resolves.toEqual({ cursor: 4, events: [] });
  });

  it('replays a gap before applying the live event', async () => {
    const result = await reconcileEvent(1, event(4), async () => [event(2), event(3), event(4)]);
    expect(result.cursor).toBe(4);
    expect(result.events.map((item) => item.projectSequence)).toEqual([2, 3, 4]);
  });

  it('advances across events removed by permanent deletion', async () => {
    await expect(reconcileEvent(1, event(4), async () => [event(2)])).resolves.toEqual({
      cursor: 4,
      events: [event(2), event(4)],
    });
  });
});
