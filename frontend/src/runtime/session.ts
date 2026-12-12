import type { AgentData } from '../types/canvas';
import type { RuntimeStatus } from './contract';

const endedStatuses: ReadonlySet<RuntimeStatus> = new Set(['cancelled', 'completed', 'failed']);

export function isSessionEnded(status: RuntimeStatus): boolean {
  return endedStatuses.has(status);
}

/** True when the agent can take a new task, be archived or be deleted. A failed session also
 * ended, even though the agent still shows as needing attention. */
export function needsNewSession(agent: Pick<AgentData, 'sessionId' | 'sessionStatus' | 'status'>): boolean {
  if (!agent.sessionId) return true;
  return agent.sessionStatus ? isSessionEnded(agent.sessionStatus) : agent.status === 'Idle';
}
