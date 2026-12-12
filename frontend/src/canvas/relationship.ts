import type { Connection } from '@xyflow/react';

import type {
  AgentEdge,
  AgentNode,
  RelationshipData,
  RelationshipKind,
  RelationshipStatus,
} from '../types/canvas';

export const relationshipLabels: Record<RelationshipKind, string> = {
  message: 'Message',
  dependency: 'Dependency',
  handoff: 'Handoff',
  review: 'Review',
};

export const relationshipStatuses: Record<RelationshipKind, RelationshipStatus> = {
  message: 'sent',
  dependency: 'active',
  handoff: 'pending',
  review: 'pending',
};

export type RelationshipDraft = {
  kind: RelationshipKind;
  summary: string;
  artifacts: string;
};

export const emptyRelationshipDraft: RelationshipDraft = {
  kind: 'message',
  summary: '',
  artifacts: '',
};

export type RelationshipValidationError =
  | 'missing-agent'
  | 'same-agent'
  | 'cross-project'
  | 'duplicate';

export function relationshipIsAnimated(data: RelationshipData): boolean {
  return data.kind !== 'dependency' && (data.status === 'pending' || data.status === 'sent');
}

export function validateRelationship(
  connection: Connection,
  kind: RelationshipKind,
  agents: AgentNode[],
  edges: AgentEdge[],
): RelationshipValidationError | null {
  const source = agents.find((agent) => agent.id === connection.source);
  const target = agents.find((agent) => agent.id === connection.target);
  if (!source || !target) return 'missing-agent';
  if (source.id === target.id) return 'same-agent';
  if (source.data.project !== target.data.project) return 'cross-project';
  if (edges.some((edge) => edge.source === source.id && edge.target === target.id && edge.data?.kind === kind)) {
    return 'duplicate';
  }
  return null;
}

export function createRelationshipEdge(
  connection: Connection,
  draft: RelationshipDraft,
  id: string,
): AgentEdge {
  const data: RelationshipData = {
    kind: draft.kind,
    summary: draft.summary.trim(),
    status: relationshipStatuses[draft.kind],
    artifacts: draft.artifacts.split(',').map((item) => item.trim()).filter(Boolean),
    createdAt: new Date().toISOString(),
  };
  return {
    id,
    type: 'relationship',
    source: connection.source ?? '',
    target: connection.target ?? '',
    label: relationshipLabels[draft.kind],
    animated: relationshipIsAnimated(data),
    data,
  };
}

export function normalizeRelationshipEdge(edge: AgentEdge): AgentEdge {
  if (edge.data?.kind) {
    return { ...edge, type: 'relationship', label: relationshipLabels[edge.data.kind], animated: relationshipIsAnimated(edge.data) };
  }
  const label = String(edge.label ?? 'Connection').toLowerCase();
  const kind: RelationshipKind = label === 'handoff' ? 'handoff' : label === 'review' ? 'review' : 'message';
  const data: RelationshipData = {
    kind,
    summary: 'Legacy local relationship',
    status: relationshipStatuses[kind],
    artifacts: [],
    createdAt: new Date(0).toISOString(),
  };
  return { ...edge, type: 'relationship', label: relationshipLabels[kind], animated: relationshipIsAnimated(data), data };
}
