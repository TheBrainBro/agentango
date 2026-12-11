import { beforeEach, describe, expect, it } from 'vitest';

import { demoAgents, demoEdges } from '../data/demo';
import { clearCanvasState, defaultViewport, loadCanvasState, saveCanvasState } from './storage';

describe('canvas storage', () => {
  beforeEach(clearCanvasState);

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
});
