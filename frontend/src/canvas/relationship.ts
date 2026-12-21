import type { Connection } from '@xyflow/react';
import { GitBranch, MessageCircle, PackageOpen, Search, type LucideIcon } from 'lucide-react';

import type {
  AgentEdge,
  AgentNode,
  RelationshipData,
  RelationshipKind,
} from '../types/canvas';
import type { CoordinationKind, Relationship } from '../types/coordination';

export const relationshipLabels: Record<RelationshipKind, string> = {
  message: 'Message',
  dependency: 'Dependency',
  handoff: 'Handoff',
  review: 'Review',
};

export const relationshipIcons: Record<RelationshipKind, LucideIcon> = {
  message: MessageCircle,
  dependency: GitBranch,
  handoff: PackageOpen,
  review: Search,
};

export const relationshipPrompts: Record<RelationshipKind, string> = {
  message: 'What should it know?',
  dependency: 'What has to be finished first?',
  handoff: 'What is done, and what is left to do?',
  review: 'What should be reviewed?',
};

/** What the relationship is for. The arrow always follows the order of the work, so the target of
 * a dependency is the one that waits. */
export function describeRelationship(kind: RelationshipKind, source: string, target: string): string {
  return {
    message: `${source} tells ${target} something it should know. Both keep working.`,
    dependency: `${target} waits until ${source} finishes.`,
    handoff: `${source} finishes its part, and ${target} continues from there.`,
    review: `${target} reviews the work of ${source} and sends back comments.`,
  }[kind];
}

/** What happens when the user creates it. With `repeat`, it happens again after each turn of the
 * source. */
export function explainDelivery(kind: RelationshipKind, target: string, source = '', repeat = false): string {
  if (kind === 'dependency') return 'Only a drawing: agents do not receive it.';
  if (repeat && kind === 'message') return `Each time ${source} finishes a turn, ${target} reads what it was asked and what it answered with its next turn. It does not start any work.`;
  if (repeat) return `Each time ${source} finishes a turn, ${target} gets what it was asked and what it answered, and starts as soon as it is free. The result goes back to ${source}.`;
  if (kind === 'message') return `${target} reads it with its next turn. It does not start any work.`;
  return `${target} starts as soon as it is free, with the last turn of ${source || 'the sender'}.`;
}

/** What an item sent once, and not by a relationship that lasts, does with its arrow. */
export function explainOneTime(kind: CoordinationKind, target: string): string {
  if (kind === 'message') return `Sent once, not after each turn. Its arrow goes away when ${target} receives it.`;
  return `Sent once, not after each turn. Its arrow goes away when ${target} completes it, or when it is declined, rejected or cancelled.`;
}

/** Only messages, handoffs and reviews are sent. */
export function canRepeat(kind: RelationshipKind): kind is 'message' | 'handoff' | 'review' {
  return kind !== 'dependency';
}

export type RelationshipDraft = {
  kind: RelationshipKind;
  summary: string;
  artifacts: string;
  /** It lasts, and sends after each turn of the source. Otherwise it is sent once, now. */
  repeat: boolean;
  /** With it, the work goes back until it is right, at most this many times. */
  maxRounds: number | null;
};

export const DEFAULT_ROUNDS = 3;
// As many as the backend allows.
export const ROUND_CHOICES = Array.from({ length: 10 }, (_, index) => index + 1);

/** Only what gives work can go back until it is right. */
export function canCycle(kind: RelationshipKind): kind is 'handoff' | 'review' {
  return kind === 'handoff' || kind === 'review';
}

/** What a cycle does. A review goes back to its source, and a handoff is the way back itself. */
export function explainCycle(kind: 'handoff' | 'review', source: string, target: string, maxRounds: number): string {
  const limit = maxRounds === 1 ? 'once' : `${maxRounds} times`;
  if (kind === 'review') return `${target} says if the work is right. If not, its changes go back to ${source}, and ${target} reviews again, ${limit} at most. What leaves ${target} only goes when the work is right. If it never is, the cycle stops and you see it in Inbox.`;
  return `${source} says if the work that it received is right. If not, it goes back to ${target} with the changes, ${limit} at most. What else leaves ${source} only goes when the work is right. If it never is, the cycle stops and you see it in Inbox.`;
}

export const emptyRelationshipDraft: RelationshipDraft = {
  kind: 'message',
  summary: '',
  artifacts: '',
  repeat: true,
  maxRounds: null,
};

export type RelationshipValidationError =
  | 'missing-agent'
  | 'same-agent'
  | 'cross-project'
  | 'duplicate';

export function relationshipIsAnimated(kind: RelationshipKind): boolean {
  return kind !== 'dependency';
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
    artifacts: draft.artifacts.split(',').map((item) => item.trim()).filter(Boolean),
    createdAt: new Date().toISOString(),
  };
  return {
    id,
    type: 'relationship',
    source: connection.source ?? '',
    target: connection.target ?? '',
    label: relationshipLabels[draft.kind],
    animated: relationshipIsAnimated(draft.kind),
    data,
  };
}

/** The agents as the API left them after a lasting relationship was created: the target of a
 * review starts a new conversation for each one, until the user turns it off. */
export function afterRelationshipCreated(nodes: AgentNode[], relationship: Relationship): AgentNode[] {
  if (relationship.kind !== 'review') return nodes;
  return nodes.map((node) => node.id === relationship.targetId && !node.data.newConversationPerTask
    ? { ...node, data: { ...node.data, newConversationPerTask: true } }
    : node);
}
