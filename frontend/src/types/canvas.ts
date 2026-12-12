import type { Edge, Node, Viewport } from '@xyflow/react';

export type AgentProvider = 'Claude' | 'Codex';
export type AgentStatus = 'Working' | 'Waiting' | 'Needs attention' | 'Idle';

export type ActionKind = 'approval' | 'blocker' | 'decision' | 'review';

export type AgentAction = {
  id: string;
  kind: ActionKind;
  title: string;
  summary: string;
  age: string;
};

export type ChangeSummary = {
  files: number;
  additions: number;
  deletions: number;
  diff: string[];
};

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
  actions?: AgentAction[];
  changes?: ChangeSummary;
};

export type AgentNode = Node<AgentData, 'agent'>;
export type AgentEdge = Edge;
export type StoredCanvasState = {
  version: 1;
  nodes: AgentNode[];
  edges: AgentEdge[];
  viewport: Viewport;
};

