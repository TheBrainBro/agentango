import type { Edge, Node, Viewport } from '@xyflow/react';

export type AgentProvider = 'Claude' | 'Codex';
export type AgentStatus = 'Working' | 'Waiting' | 'Needs attention' | 'Idle';

export type AgentData = {
  name: string;
  provider: AgentProvider;
  project: string;
  repository: string;
  status: AgentStatus;
  task: string;
  issue?: number;
  definition: string;
  events: string[];
};

export type AgentNode = Node<AgentData, 'agent'>;
export type AgentEdge = Edge;
export type StoredCanvasState = {
  version: 1;
  nodes: AgentNode[];
  edges: AgentEdge[];
  viewport: Viewport;
};

