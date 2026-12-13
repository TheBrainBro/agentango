import type { Edge, Node } from '@xyflow/react';
import type { DataOrigin, RuntimeStatus } from '../runtime/contract';

export type AgentProvider = 'Claude Code' | 'Codex' | 'Simulator';
export type AgentStatus = 'Working' | 'Waiting' | 'Needs attention' | 'Idle';

export type ActionKind = 'error' | 'approval' | 'blocker' | 'decision' | 'review';

export type ToolKind = 'command' | 'read' | 'edit' | 'search' | 'web' | 'agent' | 'reasoning' | 'tool';

/** What an agent runs or wants to run. `detail` is the command, file, pattern or URL. */
export type ToolCall = { kind: ToolKind; name: string; detail: string; description: string };

export type TimelineEntry = {
  id: string;
  type: 'user' | 'assistant' | 'activity' | 'error';
  content: string;
  tool?: ToolCall;
};

export type AgentAction = {
  id: string;
  kind: ActionKind;
  title: string;
  summary: string;
  age: string;
  resolvable?: boolean;
  tool?: ToolCall;
};

export type SessionFailure = { sessionId: string; message: string; occurredAt: string };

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
  definition: string;
  events: TimelineEntry[];
  actions?: AgentAction[];
  origin: DataOrigin;
  sessionId?: string;
  sessionStatus?: RuntimeStatus;
  /** The last failure. It can belong to an older session than the current one. */
  lastFailure?: SessionFailure;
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
