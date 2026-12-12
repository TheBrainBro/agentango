import type { AgentNode } from '../types/canvas';

const statusPriority = {
  'Needs attention': 0,
  Working: 1,
  Waiting: 2,
  Idle: 3,
} as const;

export function selectFocusAgent(agents: AgentNode[], selectedId: string | null): AgentNode | undefined {
  const selected = agents.find((agent) => agent.id === selectedId);
  if (selected) return selected;
  return [...agents].sort(
    (left, right) => statusPriority[left.data.status] - statusPriority[right.data.status],
  )[0];
}
