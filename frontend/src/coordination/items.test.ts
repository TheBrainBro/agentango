import { describe, expect, it } from 'vitest';

import type { CoordinationEvent } from '../runtime/contract';
import { fixtureItem } from '../test/fixtures';
import { applyItemEvent, isOpen, isWaitingNotice, itemActions, itemEdges, itemsOf, itemsOfRelationship, itemText, mergeItem, parseArtifacts, relationshipEdges, showItemAction, takeBackItemAction } from './items';

const base = { schemaVersion: 1 as const, eventId: 'event-1', projectId: 'Project Alpha', projectSequence: 1, sessionId: null, sequence: null, agentId: 'agent-campaign', origin: 'live' as const };
const changed = (status: 'pending' | 'delivered', occurredAt: string): CoordinationEvent => (
  { ...base, type: 'coordination.status_changed', itemId: 'item-1', previousStatus: 'requested', status, by: 'user', note: '', occurredAt }
);

describe('Coordination items', () => {
  it('adds an item once and follows its status', () => {
    const { id, projectId: _project, senderId: _sender, note: _note, createdAt, updatedAt: _updated, ...rest } = fixtureItem;
    const created: CoordinationEvent = { ...base, ...rest, type: 'coordination.created', itemId: id, occurredAt: createdAt };
    const items = applyItemEvent(applyItemEvent([], created), created);
    expect(items).toEqual([fixtureItem]);
    expect(applyItemEvent(items, changed('pending', '2026-12-14T10:01:00.000Z'))[0].status).toBe('pending');
  });

  it('keeps the newest state when the answer of a command arrives after a later event', () => {
    const items = applyItemEvent([fixtureItem], changed('delivered', '2026-12-14T10:02:00.000Z'));
    expect(mergeItem(items, { ...fixtureItem, status: 'pending', updatedAt: '2026-12-14T10:01:00.000Z' })).toBe(items);
  });

  it('keeps the answer and the relationship of what a relationship sent', () => {
    const created: CoordinationEvent = { ...base, type: 'coordination.created', itemId: 'item-2', kind: 'review', recipientId: 'agent-review', requestedBy: 'relationship', content: 'Check it.', artifacts: [], uncommittedChanges: null, senderRequest: 'Answer 3', senderResponse: '3', relationshipId: 'relationship-1', status: 'pending', occurredAt: fixtureItem.createdAt };
    const [item] = applyItemEvent([], created);
    expect(item).toMatchObject({ senderRequest: 'Answer 3', senderResponse: '3', relationshipId: 'relationship-1' });
    expect(itemsOfRelationship([fixtureItem, item], 'relationship-1')).toEqual([item]);
  });

  it('draws a relationship that lasts once, also when it ended or is paused', () => {
    const relationship = { id: 'relationship-1', projectId: 'Project Alpha', kind: 'review' as const, sourceId: 'agent-campaign', targetId: 'agent-review', instructions: 'Check it.', paused: true, createdAt: fixtureItem.createdAt };
    const sent = { ...fixtureItem, kind: 'review' as const, status: 'pending' as const, relationshipId: relationship.id };
    expect(itemEdges([sent])).toEqual([]);
    expect(relationshipEdges([relationship]).map((edge) => [edge.source, edge.target, edge.animated, edge.data?.relationshipId, edge.data?.paused])).toEqual([['agent-campaign', 'agent-review', false, 'relationship-1', true]]);
  });

  it('draws a relationship that lasts as a still line, and what was sent once as a moving one', () => {
    const relationship = { id: 'relationship-1', projectId: 'Project Alpha', kind: 'review' as const, sourceId: 'agent-campaign', targetId: 'agent-review', instructions: 'Check it.', paused: false, createdAt: fixtureItem.createdAt };
    const once = { ...fixtureItem, kind: 'review' as const, status: 'pending' as const };
    expect(relationshipEdges([relationship])[0].animated).toBe(false);
    expect(itemEdges([once]).map((edge) => [edge.animated, edge.data?.relationshipId])).toEqual([[true, undefined]]);
  });

  it('does not draw the results that Agentango reports, and shows only the result', () => {
    const notice = { ...fixtureItem, kind: 'message' as const, status: 'pending' as const, requestedBy: 'system' as const, content: 'Review completed your review item-1.\n\nIt is right.' };
    expect(itemEdges([notice])).toEqual([]);
    expect(itemText(notice.content, 'system')).toBe('It is right.');
    expect(itemText('The user did not allow your review item-1.', 'system')).toBe('The user did not allow your review item-1.');
    expect(itemText('Line\n\nLine', 'user')).toBe('Line\n\nLine');
  });

  it('draws only what is open between two agents, with the latest of each type', () => {
    const edges = itemEdges([
      { ...fixtureItem, id: 'newer', createdAt: '2026-12-14T11:00:00.000Z' },
      fixtureItem,
      { ...fixtureItem, id: 'read', kind: 'message', status: 'delivered' },
      { ...fixtureItem, id: 'done', kind: 'review', status: 'completed' },
      { ...fixtureItem, id: 'for-user', kind: 'review', recipientId: null },
    ]);
    expect(edges.map((edge) => [edge.source, edge.target, edge.data?.itemId, edge.data?.waitsForUser])).toEqual([['agent-campaign', 'agent-review', 'newer', true]]);
  });

  it('lists what an agent sent and received, first what is open', () => {
    const done = { ...fixtureItem, id: 'done', status: 'completed' as const, updatedAt: '2026-12-14T12:00:00.000Z' };
    expect(itemsOf([done, fixtureItem, { ...fixtureItem, id: 'other', senderId: 'a', recipientId: 'b' }], 'agent-review').map((item) => item.id)).toEqual(['item-1', 'done']);
    expect(isOpen(done)).toBe(false);
  });

  it('lets the user start an agent that waits with what arrived, or stop waiting', () => {
    const notice = { ...fixtureItem, kind: 'blocker' as const, recipientId: null, requestedBy: 'system' as const, chainId: 'chain-1' };
    expect(isWaitingNotice(notice)).toBe(true);
    expect(itemActions(notice, false).map(({ action, label }) => [action, label])).toEqual([['cancel', 'Stop waiting'], ['complete', 'Start with what arrived']]);
    expect(isWaitingNotice({ ...notice, requestedBy: 'relationship' })).toBe(false);
  });

  it('offers only what can be done now', () => {
    const actions = (change: Partial<typeof fixtureItem>, busy = false) => itemActions({ ...fixtureItem, ...change }, busy).map((option) => option.action);
    expect(actions({})).toEqual(['decline', 'approve']);
    expect(actions({ status: 'pending' })).toEqual(['cancel', 'deliver']);
    expect(actions({ status: 'pending' }, true)).toEqual(['cancel']);
    expect(actions({ status: 'pending', kind: 'message' })).toEqual(['cancel']);
    expect(actions({ status: 'delivered' })).toEqual(['cancel', 'resend', 'complete']);
    expect(actions({ status: 'delivered' }, true)).toEqual(['cancel', 'complete']);
    expect(actions({ recipientId: null, kind: 'blocker' })).toEqual(['complete']);
    expect(actions({ status: 'rejected' })).toEqual([]);
  });

  it('reads a list of artifacts', () => {
    expect(parseArtifacts('docs/api.md, , https://example.com/1')).toEqual([
      { kind: 'other', title: '', reference: 'docs/api.md' },
      { kind: 'url', title: '', reference: 'https://example.com/1' },
    ]);
  });
});

describe('an action on an item before the backend confirms it', () => {
  const requested = { ...fixtureItem, status: 'requested' as const };

  it('shows where the action takes it at once', () => {
    expect(showItemAction([requested], requested.id, 'approve')[0].status).toBe('pending');
    expect(showItemAction([requested], requested.id, 'decline')[0].status).toBe('declined');
    const items = [requested];
    expect(showItemAction(items, requested.id, 'deliver')).toBe(items);
  });

  it('takes it back only while nothing else changed it', () => {
    const declined = showItemAction([requested], requested.id, 'decline');
    expect(takeBackItemAction(declined, requested, 'decline')[0].status).toBe('requested');
    const delivered = [{ ...requested, status: 'delivered' as const }];
    expect(takeBackItemAction(delivered, requested, 'decline')[0].status).toBe('delivered');
  });
});
