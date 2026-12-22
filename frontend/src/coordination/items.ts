import type { AgentEdge, CycleState } from '../types/canvas';
import type { CoordinationItem, CoordinationKind, CoordinationStatus, ItemAction, Relationship } from '../types/coordination';
import type { StreamEvent } from '../runtime/contract';
import { relationshipIsAnimated, relationshipLabels } from '../canvas/relationship';

/** The events repeat what the answer of a command already brought, and any of them can come first. */
export function mergeItem(items: CoordinationItem[], item: CoordinationItem): CoordinationItem[] {
  const current = items.find((candidate) => candidate.id === item.id);
  if (!current) return [...items, item];
  if (Date.parse(current.updatedAt) > Date.parse(item.updatedAt)) return items;
  return items.map((candidate) => candidate.id === item.id ? item : candidate);
}

export function applyItemEvent(items: CoordinationItem[], event: StreamEvent): CoordinationItem[] {
  if (event.type === 'coordination.created') {
    if (items.some((item) => item.id === event.itemId)) return items;
    const { itemId: id, projectId, kind, agentId: senderId, recipientId, requestedBy, content, artifacts, uncommittedChanges, senderRequest = '', senderResponse = '', relationshipId = null, chain: chainId = null, status, occurredAt } = event;
    return [...items, { id, projectId, kind, senderId, recipientId, requestedBy, content, artifacts, uncommittedChanges, senderRequest, senderResponse, relationshipId, chainId, status, note: '', createdAt: occurredAt, updatedAt: occurredAt }];
  }
  if (event.type === 'coordination.status_changed') {
    const item = items.find((candidate) => candidate.id === event.itemId);
    // It can be older than what was loaded.
    return item ? mergeItem(items, { ...item, status: event.status, note: event.note, updatedAt: event.occurredAt }) : items;
  }
  return items;
}

const openStatuses: ReadonlySet<CoordinationStatus> = new Set(['requested', 'pending', 'delivered', 'accepted']);

export function isOpen({ kind, status }: CoordinationItem): boolean {
  return openStatuses.has(status) && !(kind === 'message' && status === 'delivered');
}

export function involves(item: CoordinationItem, agentId: string): boolean {
  return item.senderId === agentId || item.recipientId === agentId;
}

/** The ones of an agent: what is open first, and then the latest. */
export function itemsOf(items: CoordinationItem[], agentId: string): CoordinationItem[] {
  return items
    .filter((item) => involves(item, agentId))
    .sort((left, right) => Number(isOpen(right)) - Number(isOpen(left)) || Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
}

/** One sentence that says who has to do something now. */
export function describeItemStatus({ kind, status, recipientId }: CoordinationItem, recipient: string, recipientBusy: boolean): string {
  if (!recipientId) {
    if (status === 'requested') return kind === 'review' ? 'Ready for your review' : 'Waiting for you';
    return status === 'completed' ? 'Done' : 'Cancelled';
  }
  return {
    requested: 'Waiting for you to allow it',
    pending: kind === 'message' ? `${recipient} reads it with its next turn` : recipientBusy ? `Waiting until ${recipient} is free` : `${recipient} has not started it yet`,
    delivered: kind === 'message' ? 'Delivered' : `${recipient} received it and has not answered yet`,
    accepted: `${recipient} accepted it`,
    completed: 'Completed',
    needs_changes: `${recipient} asked for changes`,
    rejected: `${recipient} rejected it`,
    declined: 'You did not allow it',
    cancelled: 'Cancelled',
  }[status];
}

export type ItemActionOption = { action: ItemAction; label: string; primary?: boolean; title?: string };

/** What the user can do. The backend checks it again. */
export function itemActions(item: CoordinationItem, recipientBusy: boolean): ItemActionOption[] {
  const { kind, status, recipientId } = item;
  if (!isOpen(item)) return [];
  if (isWaitingNotice(item)) return [
    { action: 'cancel', label: 'Stop waiting', title: 'Cancel the work that arrived. The agent does not start.' },
    { action: 'complete', label: 'Start with what arrived', primary: true },
  ];
  if (!recipientId) return [{ action: 'complete', label: 'Mark as done', primary: true }];
  if (status === 'requested') return [{ action: 'decline', label: 'Do not allow' }, { action: 'approve', label: 'Allow', primary: true }];
  const cancel: ItemActionOption = { action: 'cancel', label: 'Cancel', title: status === 'pending' ? undefined : 'Stop waiting for it. The agent keeps working until you stop it.' };
  if (status === 'pending') return kind === 'message' || recipientBusy ? [cancel] : [cancel, { action: 'deliver', label: 'Start now' }];
  const done: ItemActionOption = { action: 'complete', label: 'Mark as done' };
  return status === 'delivered' && !recipientBusy ? [cancel, { action: 'resend', label: 'Send again' }, done] : [cancel, done];
}

/** Agentango tells the user that an agent waits for work of several agents that may not come. */
export function isWaitingNotice({ kind, requestedBy, recipientId, chainId }: CoordinationItem): boolean {
  return kind === 'blocker' && requestedBy === 'system' && !recipientId && Boolean(chainId);
}

/** The arrows of what was sent once and is open, only the latest one of each type. A relationship
 * that lasts has its own arrow. */
export function itemEdges(items: CoordinationItem[]): AgentEdge[] {
  const latest = new Map<string, AgentEdge>();
  for (const item of [...items].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))) {
    // A result that Agentango reports goes back along the arrow that sent the work.
    if (!item.recipientId || item.kind === 'blocker' || item.relationshipId || item.requestedBy === 'system' || !isOpen(item)) continue;
    latest.set(`${item.senderId}/${item.recipientId}/${item.kind}`, {
      id: `item-${item.id}`,
      type: 'relationship',
      source: item.senderId,
      target: item.recipientId,
      label: relationshipLabels[item.kind],
      animated: relationshipIsAnimated(item.kind),
      data: { kind: item.kind, summary: item.content, artifacts: item.artifacts.map((artifact) => artifact.reference), createdAt: item.createdAt, itemId: item.id, waitsForUser: item.status === 'requested' },
    });
  }
  return [...latest.values()];
}

/** The arrows of the relationships that last. They stay until the user deletes them. */
export function relationshipEdges(relationships: Relationship[], items: CoordinationItem[] = []): AgentEdge[] {
  return relationships.map((relationship) => ({
    id: `relationship-${relationship.id}`,
    type: 'relationship',
    source: relationship.sourceId,
    target: relationship.targetId,
    label: relationshipLabels[relationship.kind],
    // A solid line: it stays. The dashed and moving one is for what was sent once and is still open.
    animated: false,
    data: { kind: relationship.kind, summary: relationship.instructions, artifacts: [], createdAt: relationship.createdAt, relationshipId: relationship.id, paused: relationship.paused, cycle: cycleState(relationship, items), whenRight: goesWhenRight(relationship, relationships) },
  }));
}

/** Where the cycle of a relationship is, in the latest work that it had. */
export function cycleState(relationship: Relationship, items: CoordinationItem[]): CycleState | undefined {
  const { maxRounds } = relationship;
  if (!maxRounds) return undefined;
  const sent = itemsOfRelationship(items, relationship.id);
  const work = sent.filter((item) => item.chainId === sent[0]?.chainId);
  const round = work.filter((item) => item.kind === relationship.kind).length;
  const status = work.some((item) => item.kind === 'blocker' && item.status === 'requested') ? 'stopped' : work.some(isOpen) ? 'running' : 'idle';
  return { round, maxRounds, status };
}

/** Whether the source of a relationship is the last agent of a cycle, who says if the work is right:
 * the reviewer, or the one that sends the work back. */
export function goesWhenRight(relationship: Relationship, relationships: Relationship[]): boolean {
  if (relationship.maxRounds) return false;
  return relationships.some(({ kind, sourceId, targetId, maxRounds }) => Boolean(maxRounds)
    && (kind === 'review' ? targetId : sourceId) === relationship.sourceId);
}

/** What a relationship sent, the latest first. */
export function itemsOfRelationship(items: CoordinationItem[], relationshipId: string): CoordinationItem[] {
  return items
    .filter((item) => item.relationshipId === relationshipId)
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

/** What the user reads of an item. A result that Agentango reports begins with a line for the agent
 * that gets it, with the id of the item, and then has the result. */
export function itemText(content: string, requestedBy?: CoordinationItem['requestedBy']): string {
  if (requestedBy !== 'system') return content;
  const result = content.indexOf('\n\n');
  return result === -1 ? content : content.slice(result + 2);
}

/** What was typed as a list, with the kind of the ones that are clear. */
export function parseArtifacts(text: string): CoordinationItem['artifacts'] {
  return text.split(',').map((item) => item.trim()).filter(Boolean)
    .map((reference) => ({ kind: /^https?:\/\//.test(reference) ? 'url' : 'other', title: '', reference }));
}

/** Whether handoffs or reviews come to the agent: an arrow points to it, or one already came. */
export function receivesTasks(agentId: string, relationships: Relationship[], items: CoordinationItem[]): boolean {
  const isTask = (kind: CoordinationKind | Relationship['kind']) => kind === 'handoff' || kind === 'review';
  return relationships.some((relationship) => relationship.targetId === agentId && isTask(relationship.kind))
    || items.some((item) => item.recipientId === agentId && isTask(item.kind));
}

/** Where each action of the user takes an item, as the backend does it. `deliver` keeps it. */
const statusAfter: Record<ItemAction, CoordinationStatus | null> = {
  approve: 'pending',
  decline: 'declined',
  cancel: 'cancelled',
  complete: 'completed',
  resend: 'pending',
  deliver: null,
};

/** Shows an action on an item before the backend confirms it. */
export function showItemAction(items: CoordinationItem[], itemId: string, action: ItemAction): CoordinationItem[] {
  const status = statusAfter[action];
  if (!status) return items;
  return items.map((item) => item.id === itemId ? { ...item, status } : item);
}

/** Takes it back, only while nothing else changed the item. */
export function takeBackItemAction(items: CoordinationItem[], before: CoordinationItem, action: ItemAction): CoordinationItem[] {
  const status = statusAfter[action];
  return items.map((item) => item.id === before.id && item.status === status ? { ...item, status: before.status } : item);
}
