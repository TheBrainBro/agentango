import type { AgentAction, AgentNode } from '../types/canvas';

export type InboxItem = AgentAction & { agent: AgentNode };

const kindPriority = { blocker: 0, approval: 1, decision: 2, review: 3 } as const;

export function getInboxItems(agents: AgentNode[]): InboxItem[] {
  return agents
    .flatMap((agent) => (agent.data.actions ?? []).map((action) => ({ ...action, agent })))
    .sort((left, right) => kindPriority[left.kind] - kindPriority[right.kind]);
}
