import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { demoAgents, demoEdges } from '../data/demo';
import {
  clearCanvasState,
  createCanvasStatePersistence,
  defaultViewport,
  loadCanvasState,
  saveCanvasState,
} from './storage';

describe('canvas storage', () => {
  beforeEach(clearCanvasState);
  afterEach(() => vi.useRealTimers());

  it('round-trips agent positions, relationships and viewport', () => {
    const viewport = { x: 120, y: -40, zoom: 1.2 };
    const movedAgents = [
      { ...demoAgents[0], position: { x: 333, y: 444 } },
      ...demoAgents.slice(1),
    ];

    saveCanvasState(movedAgents, demoEdges, viewport);

    expect(loadCanvasState(demoAgents, demoEdges)).toEqual({
      version: 1,
      nodes: movedAgents,
      edges: demoEdges,
      viewport,
    });
  });

  it('falls back safely when stored canvas data is invalid', () => {
    localStorage.setItem(
      'agentango.canvas.v1',
      JSON.stringify({ version: 1, nodes: [{ type: 'agent', position: null }] }),
    );

    expect(loadCanvasState(demoAgents, demoEdges)).toEqual({
      version: 1,
      nodes: demoAgents,
      edges: demoEdges,
      viewport: defaultViewport,
    });
  });

  it('does not persist runtime sessions, events or approvals', () => {
    const runtimeAgent = {
      ...demoAgents[0],
      data: {
        ...demoAgents[0].data,
        sessionId: 'session-1',
        events: [...demoAgents[0].data.events, 'Transient runtime event'],
        runtimeEventCount: 1,
        actions: [
          ...(demoAgents[0].data.actions ?? []),
          { id: 'approval-1', kind: 'approval' as const, title: 'Approve', summary: 'Transient approval', age: 'Now', resolvable: true },
        ],
        runtimeActionIds: ['approval-1'],
      },
    };

    saveCanvasState([runtimeAgent], [], defaultViewport);
    const restored = loadCanvasState([], []).nodes[0];

    expect(restored.data.sessionId).toBeUndefined();
    expect(restored.data.events).toEqual(demoAgents[0].data.events);
    expect(restored.data.actions).toEqual(demoAgents[0].data.actions);
  });

  it('adds new bundled fields to previously stored demo agents', () => {
    const oldAgent = JSON.parse(JSON.stringify(demoAgents[0]));
    delete oldAgent.data.actions;
    delete oldAgent.data.changes;
    oldAgent.position = { x: 700, y: 800 };
    saveCanvasState([oldAgent], [], defaultViewport);

    const restored = loadCanvasState(demoAgents, demoEdges).nodes[0];
    expect(restored.position).toEqual({ x: 700, y: 800 });
    expect(restored.data.actions).toEqual(demoAgents[0].data.actions);
    expect(restored.data.changes).toEqual(demoAgents[0].data.changes);
  });

  it('migrates legacy edges to typed relationships', () => {
    const legacyEdge = { id: 'legacy', source: 'agent-campaign', target: 'agent-review', label: 'Review', animated: true };
    localStorage.setItem('agentango.canvas.v1', JSON.stringify({ version: 1, nodes: demoAgents, edges: [legacyEdge], viewport: defaultViewport }));
    expect(loadCanvasState(demoAgents, demoEdges).edges[0]).toMatchObject({ type: 'relationship', label: 'Review', data: { kind: 'review', status: 'pending' } });
  });

  it('groups rapid canvas changes into one persistence write', () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const persistence = createCanvasStatePersistence(save, 160);
    const firstMove = [{ ...demoAgents[0], position: { x: 200, y: 200 } }];
    const finalMove = [{ ...demoAgents[0], position: { x: 260, y: 280 } }];

    persistence.schedule(firstMove, demoEdges, defaultViewport);
    vi.advanceTimersByTime(100);
    persistence.schedule(finalMove, demoEdges, defaultViewport);
    vi.advanceTimersByTime(159);

    expect(save).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);

    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(finalMove, demoEdges, defaultViewport);
  });

  it('flushes the latest pending canvas state immediately', () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const persistence = createCanvasStatePersistence(save);

    persistence.schedule(demoAgents, demoEdges, defaultViewport);
    persistence.flush();

    expect(save).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(save).toHaveBeenCalledOnce();
  });
});
