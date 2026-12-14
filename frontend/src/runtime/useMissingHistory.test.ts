import { renderHook, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import type { AgentNode } from '../types/canvas';
import type { RuntimeEvent } from './contract';
import { useMissingHistory } from './useMissingHistory';

const [fixture, other] = fixtureAgents;
const event: RuntimeEvent = { schemaVersion: 1, eventId: 'event-1', sequence: 1, projectSequence: 1, occurredAt: '2026-12-10T10:00:00Z', projectId: fixture.data.project, agentId: fixture.id, sessionId: 'session-1', origin: 'live', type: 'message.created', role: 'user', content: 'First task', commandId: '1' };

describe('missing history', () => {
  it('loads once the conversation that was opened again', async () => {
    const sessionEvents = vi.fn(async () => [event]);
    const reopened: AgentNode = { ...fixture, data: { ...fixture.data, sessionId: 'session-1', sessionStatus: 'waiting_for_input', events: [], historyMissing: true } };
    const { result } = renderHook(() => {
      const [nodes, setNodes] = useState([reopened, other]);
      useMissingHistory({ sessionEvents }, nodes, setNodes, vi.fn());
      return nodes;
    });

    await waitFor(() => expect(result.current[0].data.historyMissing).toBe(false));
    expect(result.current[0].data.events.map((entry) => entry.content)).toEqual(['First task']);
    expect(result.current[1]).toBe(other);
    expect(sessionEvents).toHaveBeenCalledExactlyOnceWith(fixture.data.project, 'session-1');
  });
});
