import { beforeEach, describe, expect, it } from 'vitest';

import { fixtureAgents, fixtureEdges } from '../test/fixtures';
import { defaultViewport, loadLocalCanvas, saveLocalCanvas } from './localStorage';

describe('local canvas storage', () => {
  beforeEach(() => localStorage.clear());

  it('stores only positions, visual relationships and viewport', () => {
    saveLocalCanvas(fixtureAgents, fixtureEdges, defaultViewport);

    const stored = localStorage.getItem('agentango.local-canvas.v1') ?? '';

    expect(stored).toContain('positions');
    expect(stored).not.toContain('definition');
    expect(stored).not.toContain('sessionId');
  });

  it('restores positions only for canonical agents returned by Django', () => {
    saveLocalCanvas(fixtureAgents, fixtureEdges, { x: 10, y: 20, zoom: 1.1 });
    const canonical = [{ ...fixtureAgents[0], position: { x: 0, y: 0 } }];

    const restored = loadLocalCanvas(canonical);

    expect(restored.nodes[0].position).toEqual(fixtureAgents[0].position);
    expect(restored.edges).toEqual([]);
    expect(restored.viewport).toEqual({ x: 10, y: 20, zoom: 1.1 });
  });

  it('falls back safely when stored data is invalid', () => {
    localStorage.setItem('agentango.local-canvas.v1', '{invalid');
    expect(loadLocalCanvas(fixtureAgents)).toEqual({
      nodes: fixtureAgents,
      edges: [],
      viewport: defaultViewport,
    });
  });
});
