import { needsNewSession } from '../runtime/session';
import type { AgentNode } from '../types/canvas';

const statusPriority = { Blocked: 0, Working: 1, Idle: 2 } as const;

/** An idle agent with an open conversation goes before one without it. */
function priority({ data }: AgentNode): number {
  return statusPriority[data.status] + (needsNewSession(data) ? 0.5 : 0);
}

export function selectFocusAgent(agents: AgentNode[], selectedId: string | null): AgentNode | undefined {
  const selected = agents.find((agent) => agent.id === selectedId);
  if (selected) return selected;
  return [...agents].sort(
    (left, right) => priority(left) - priority(right),
  )[0];
}
