import type { Viewport, XYPosition } from '@xyflow/react';

import type { AgentEdge, AgentNode } from '../types/canvas';

/** Where the camera of each canvas is, by project id (or the id of the view with every project). */
export type CanvasViewports = Record<string, Viewport>;

const KEY = 'agentango.local-canvas.v1';
// Before, one viewport served every project. It is ignored, so each project fits its agents the first time.
type LocalCanvas = { version: 1; positions: Record<string, XYPosition>; edges: AgentEdge[]; viewports?: CanvasViewports };

export function loadLocalCanvas(nodes: AgentNode[]): { nodes: AgentNode[]; edges: AgentEdge[]; viewports: CanvasViewports } {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null') as LocalCanvas | null;
    if (!parsed || parsed.version !== 1) return { nodes, edges: [], viewports: {} };
    const ids = new Set(nodes.map((node) => node.id));
    return {
      nodes: nodes.map((node) => parsed.positions[node.id] ? { ...node, position: parsed.positions[node.id] } : node),
      edges: parsed.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
      viewports: parsed.viewports ?? {},
    };
  } catch {
    return { nodes, edges: [], viewports: {} };
  }
}

export function saveLocalCanvas(nodes: AgentNode[], edges: AgentEdge[], viewports: CanvasViewports): void {
  const positions = Object.fromEntries(nodes.map((node) => [node.id, node.position]));
  localStorage.setItem(KEY, JSON.stringify({ version: 1, positions, edges, viewports } satisfies LocalCanvas));
}
