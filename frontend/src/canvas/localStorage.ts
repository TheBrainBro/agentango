import type { Viewport, XYPosition } from '@xyflow/react';

import type { AgentEdge, AgentNode } from '../types/canvas';

export const defaultViewport: Viewport = { x: 0, y: 0, zoom: 0.85 };

const KEY = 'agentango.local-canvas.v1';
type LocalCanvas = { version: 1; positions: Record<string, XYPosition>; edges: AgentEdge[]; viewport: Viewport };

export function loadLocalCanvas(nodes: AgentNode[]): { nodes: AgentNode[]; edges: AgentEdge[]; viewport: Viewport } {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null') as LocalCanvas | null;
    if (!parsed || parsed.version !== 1) return { nodes, edges: [], viewport: defaultViewport };
    const ids = new Set(nodes.map((node) => node.id));
    return {
      nodes: nodes.map((node) => parsed.positions[node.id] ? { ...node, position: parsed.positions[node.id] } : node),
      edges: parsed.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
      viewport: parsed.viewport,
    };
  } catch {
    return { nodes, edges: [], viewport: defaultViewport };
  }
}

export function saveLocalCanvas(nodes: AgentNode[], edges: AgentEdge[], viewport: Viewport): void {
  const positions = Object.fromEntries(nodes.map((node) => [node.id, node.position]));
  localStorage.setItem(KEY, JSON.stringify({ version: 1, positions, edges, viewport } satisfies LocalCanvas));
}
