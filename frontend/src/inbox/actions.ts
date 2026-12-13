import type { AgentAction, AgentNode } from '../types/canvas';

export type InboxItem = AgentAction & { agent: AgentNode };

const kindPriority = { error: 0, blocker: 1, approval: 2, question: 3, decision: 4, review: 5 } as const;

export function getInboxItems(agents: AgentNode[]): InboxItem[] {
  return agents
    .flatMap((agent) => [...stoppedSessionItems(agent), ...(agent.data.actions ?? [])].map((action) => ({ ...action, agent })))
    .sort((left, right) => kindPriority[left.kind] - kindPriority[right.kind]);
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
