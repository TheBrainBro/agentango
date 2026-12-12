import type { Edge, Node, Viewport } from '@xyflow/react';
import type { DataOrigin, RuntimeStatus } from '../runtime/contract';

export type AgentProvider = 'Claude' | 'Claude Code' | 'Codex' | 'Simulator';
export type AgentStatus = 'Working' | 'Waiting' | 'Needs attention' | 'Idle';

export type ActionKind = 'approval' | 'blocker' | 'decision' | 'review';

export type AgentAction = {
  id: string;
  kind: ActionKind;
  title: string;
  summary: string;
  age: string;
  resolvable?: boolean;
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
  model?: string;
  reasoningEffort?: string;
  approvalMode?: 'ask' | 'auto_review';
  project: string;
  projectName?: string;
  repositoryId?: string | null;
  repository: string;
  status: AgentStatus;
  task: string;
  issue?: number;
  definition: string;
  events: string[];
  actions?: AgentAction[];
  changes?: ChangeSummary;
  origin: DataOrigin;
  sessionId?: string;
  sessionStatus?: RuntimeStatus;
  runtimeEventCount?: number;
  runtimeActionIds?: string[];
};

export type AgentNode = Node<AgentData, 'agent'>;
export type RelationshipKind = 'message' | 'dependency' | 'handoff' | 'review';
export type RelationshipStatus = 'sent' | 'pending' | 'acknowledged' | 'active';

export type RelationshipData = {
  kind: RelationshipKind;
  summary: string;
  status: RelationshipStatus;
  artifacts: string[];
  createdAt: string;
};

export type AgentEdge = Edge<RelationshipData, 'relationship'>;
export type StoredCanvasState = {
  version: 1;
  nodes: AgentNode[];
  edges: AgentEdge[];
  viewport: Viewport;
};

