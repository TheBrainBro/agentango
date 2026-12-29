import type { Promotion } from '../api/contracts';
import { promotionActionId } from '../promotions/state';
import { pendingActions } from '../runtime/projection';
import type { AgentAction, AgentNode } from '../types/canvas';
import type { CoordinationItem } from '../types/coordination';
import { isWaitingNotice } from '../coordination/items';

export type InboxItem = AgentAction & { agent: AgentNode };

const kindPriority = { error: 0, blocker: 1, approval: 2, question: 3, decision: 4, handoff: 5, review: 6 } as const;

export function getInboxItems(agents: AgentNode[], items: CoordinationItem[] = [], promotions: Promotion[] = []): InboxItem[] {
  return agents
    .flatMap((agent) => [
      ...stoppedSessionItems(agent),
      ...pendingActions(agent.data),
      ...items.filter((item) => item.senderId === agent.id && item.status === 'requested').map((item) => requestedItem(item, agent, agents)),
      ...promotions.filter((promotion) => promotion.agentId === agent.id && promotion.status === 'awaiting_approval').map((promotion) => promotionItem(promotion, agent)),
    ].map((action) => ({ ...action, agent })))
    .sort((left, right) => kindPriority[left.kind] - kindPriority[right.kind]);
}

/** What an agent asks for, which waits for the user. */
function requestedItem(item: CoordinationItem, sender: AgentNode, agents: AgentNode[]): AgentAction {
  const { id, kind, recipientId, requestedBy, content, createdAt } = item;
  const { name } = sender.data;
  const recipient = agents.find((agent) => agent.id === recipientId)?.data.name ?? 'another agent';
  const title = isWaitingNotice(item) ? `${name} waits for work that may not come`
    : kind === 'blocker' && requestedBy === 'relationship' ? `A cycle with ${name} stopped`
    : kind === 'blocker' ? `${name} is blocked`
    : !recipientId ? `${name} asks for your review`
      : kind === 'review' ? `${name} wants ${recipient} to review its work` : `${name} wants to hand off its work to ${recipient}`;
  return { id, kind: kind === 'blocker' ? 'blocker' : recipientId ? 'handoff' : 'review', title, summary: content, age: new Date(createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) };
}

/** A promotion waits for the approval of the user. */
function promotionItem(promotion: Promotion, agent: AgentNode): AgentAction {
  const { sourceBranch, targetBranch, requestedBy, summary, createdAt } = promotion;
  return {
    id: promotionActionId(promotion),
    kind: 'approval',
    title: requestedBy === 'agent' ? `${agent.data.name} wants to promote ${sourceBranch} to ${targetBranch}` : `Promote ${sourceBranch} to ${targetBranch}`,
    summary: summary || 'Review what it moves in the Promotions tab, and approve it to open its pull request.',
    age: new Date(createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
  };
}

/** A session that stopped on its own also needs the user. The item is not stored: it goes away when
 * the agent works again. */
function stoppedSessionItems({ data }: AgentNode): AgentAction[] {
  if (data.sessionStatus !== 'failed' && data.sessionStatus !== 'disconnected') return [];
  const failure = data.lastFailure?.sessionId === data.sessionId ? data.lastFailure : undefined;
  return [{
    // A session can fail again after it continues, and each failure is a new item.
    id: ['stopped', data.sessionId, failure?.occurredAt].filter(Boolean).join('-'),
    kind: 'error',
    title: data.sessionStatus === 'failed' || failure ? `${data.name} stopped with an error` : `${data.name} lost its connection`,
    // Some provider errors have no text.
    summary: failure?.message.trim() || 'Open the agent to see what happened.',
    age: failure ? new Date(failure.occurredAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '',
  }];
}
