import type { Viewport } from '@xyflow/react';

import type { AgentEdge, AgentNode, StoredCanvasState } from '../types/canvas';
import { normalizeRelationshipEdge } from './relationship';

const STORAGE_KEY = 'agentango.canvas.v1';
export const defaultViewport: Viewport = { x: 0, y: 0, zoom: 0.85 };

function isAgentNode(node: unknown): node is AgentNode {
  if (typeof node !== 'object' || node === null) return false;

  const candidate = node as Partial<AgentNode>;
  const data = candidate.data as Partial<AgentNode['data']> | undefined;
  return (
    candidate.type === 'agent' &&
    typeof candidate.id === 'string' &&
    typeof candidate.position === 'object' &&
    candidate.position !== null &&
    Number.isFinite(candidate.position.x) &&
    Number.isFinite(candidate.position.y) &&
    typeof data?.name === 'string' &&
    (data.provider === 'Claude' || data.provider === 'Codex' || data.provider === 'Simulator') &&
    typeof data.project === 'string' &&
    typeof data.repository === 'string' &&
    typeof data.task === 'string' &&
    (data.origin === undefined || ['live', 'simulated', 'unavailable'].includes(data.origin)) &&
    Array.isArray(data.events)
  );
}

function isCanvasState(value: unknown): value is StoredCanvasState {
  if (typeof value !== 'object' || value === null) return false;

  const state = value as Partial<StoredCanvasState>;
  return (
    state.version === 1 &&
    Array.isArray(state.nodes) &&
    state.nodes.every(isAgentNode) &&
    Array.isArray(state.edges) &&
    typeof state.viewport === 'object' &&
    state.viewport !== null &&
    Number.isFinite(state.viewport.x) &&
    Number.isFinite(state.viewport.y) &&
    Number.isFinite(state.viewport.zoom)
  );
}

export function loadCanvasState(
  fallbackNodes: AgentNode[],
  fallbackEdges: AgentEdge[],
): StoredCanvasState {
  try {
    const rawValue = localStorage.getItem(STORAGE_KEY);
    if (rawValue === null) {
      return { version: 1, nodes: fallbackNodes, edges: fallbackEdges, viewport: defaultViewport };
    }

    const parsedValue: unknown = JSON.parse(rawValue);
    if (!isCanvasState(parsedValue)) {
      return { version: 1, nodes: fallbackNodes, edges: fallbackEdges, viewport: defaultViewport };
    }

    const fallbackById = new Map(fallbackNodes.map((node) => [node.id, node]));
    const nodes = parsedValue.nodes.map((node) => {
      const fallback = fallbackById.get(node.id);
      return fallback
        ? { ...node, data: { ...fallback.data, ...node.data, sessionId: undefined, runtimeEventCount: undefined, runtimeActionIds: undefined } }
        : { ...node, data: { ...node.data, origin: node.data.origin ?? 'simulated', sessionId: undefined, runtimeEventCount: undefined, runtimeActionIds: undefined } };
    });

    return { ...parsedValue, nodes, edges: parsedValue.edges.map(normalizeRelationshipEdge) };
  } catch {
    return { version: 1, nodes: fallbackNodes, edges: fallbackEdges, viewport: defaultViewport };
  }
}

export function saveCanvasState(
  nodes: AgentNode[],
  edges: AgentEdge[],
  viewport: Viewport,
): void {
  const persistentNodes = nodes.map((node) => {
    const runtimeEventCount = node.data.runtimeEventCount ?? 0;
    const runtimeActionIds = new Set(node.data.runtimeActionIds ?? []);
    return {
      ...node,
      data: {
        ...node.data,
        events: runtimeEventCount > 0 ? node.data.events.slice(0, -runtimeEventCount) : node.data.events,
        actions: node.data.actions?.filter((action) => !runtimeActionIds.has(action.id)),
        sessionId: undefined,
        runtimeEventCount: undefined,
        runtimeActionIds: undefined,
      },
    };
  });
  const state: StoredCanvasState = { version: 1, nodes: persistentNodes, edges, viewport };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

type CanvasStateSnapshot = {
  nodes: AgentNode[];
  edges: AgentEdge[];
  viewport: Viewport;
};

export function createCanvasStatePersistence(
  save: typeof saveCanvasState = saveCanvasState,
  delay = 160,
) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pending: CanvasStateSnapshot | undefined;

  const persist = () => {
    if (!pending) return;
    const snapshot = pending;
    pending = undefined;
    timeout = undefined;
    save(snapshot.nodes, snapshot.edges, snapshot.viewport);
  };

  return {
    schedule(nodes: AgentNode[], edges: AgentEdge[], viewport: Viewport) {
      pending = { nodes, edges, viewport };
      if (timeout !== undefined) clearTimeout(timeout);
      timeout = setTimeout(persist, delay);
    },
    flush() {
      if (timeout !== undefined) clearTimeout(timeout);
      persist();
    },
  };
}

export function clearCanvasState(): void {
  localStorage.removeItem(STORAGE_KEY);
}

