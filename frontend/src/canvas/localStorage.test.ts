import { beforeEach, describe, expect, it } from 'vitest';

import { fixtureAgents, fixtureEdges } from '../test/fixtures';
import { loadLocalCanvas, saveLocalCanvas } from './localStorage';

describe('local canvas storage', () => {
  beforeEach(() => localStorage.clear());

  it('stores only positions, visual relationships and viewport', () => {
    saveLocalCanvas(fixtureAgents, fixtureEdges, {});

    const stored = localStorage.getItem('agentango.local-canvas.v1') ?? '';

    expect(stored).toContain('positions');
    expect(stored).not.toContain('definition');
    expect(stored).not.toContain('sessionId');
  });

  it('restores positions only for canonical agents returned by Django', () => {
    saveLocalCanvas(fixtureAgents, fixtureEdges, { alpha: { x: 10, y: 20, zoom: 1.1 } });
    const canonical = [{ ...fixtureAgents[0], position: { x: 0, y: 0 } }];

    const restored = loadLocalCanvas(canonical);

    expect(restored.nodes[0].position).toEqual(fixtureAgents[0].position);
    expect(restored.edges).toEqual([]);
    expect(restored.viewports).toEqual({ alpha: { x: 10, y: 20, zoom: 1.1 } });
  });

  it('falls back safely when stored data is invalid', () => {
    localStorage.setItem('agentango.local-canvas.v1', '{invalid');
    expect(loadLocalCanvas(fixtureAgents)).toEqual({
      nodes: fixtureAgents,
      edges: [],
      viewports: {},
    });
  });

  it('keeps a viewport for each project', () => {
    saveLocalCanvas(fixtureAgents, fixtureEdges, { alpha: { x: 10, y: 20, zoom: 1.1 }, beta: { x: -300, y: 0, zoom: 0.5 } });

    expect(loadLocalCanvas(fixtureAgents).viewports).toEqual({
      alpha: { x: 10, y: 20, zoom: 1.1 },
      beta: { x: -300, y: 0, zoom: 0.5 },
    });
  });

  it('forgets the single viewport stored before, so each project fits its agents once', () => {
    localStorage.setItem('agentango.local-canvas.v1', JSON.stringify({ version: 1, positions: {}, edges: [], viewport: { x: 900, y: 900, zoom: 1 } }));

    expect(loadLocalCanvas(fixtureAgents).viewports).toEqual({});
  });
});
