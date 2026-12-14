import type { AgentData } from '../types/canvas';
import type { RuntimeStatus } from './contract';

const busyStatuses: ReadonlySet<RuntimeStatus> = new Set(['starting', 'running', 'waiting_for_approval', 'cancelling']);
const endedStatuses: ReadonlySet<RuntimeStatus> = new Set(['cancelled', 'completed', 'failed']);

export function isSessionEnded(status: RuntimeStatus): boolean {
  return endedStatuses.has(status);
}

/** True while the agent works or waits for the user. Meanwhile it cannot be archived or deleted. */
export function isBusy({ status, sessionStatus }: Pick<AgentData, 'sessionStatus' | 'status'>): boolean {
  return sessionStatus ? busyStatuses.has(sessionStatus) : status === 'Working';
}

/** True while there is something to stop: the agent is busy, or its message waits for other agents. */
export function canStop(agent: Pick<AgentData, 'sessionStatus' | 'status'>): boolean {
  return agent.sessionStatus === 'queued' || isBusy(agent);
}

/** True when the next message starts a new conversation. A failed session also
 * ended, even though the agent still shows as needing attention. */
export function needsNewSession(agent: Pick<AgentData, 'sessionId' | 'sessionStatus' | 'status'>): boolean {
  if (!agent.sessionId) return true;
  return agent.sessionStatus ? isSessionEnded(agent.sessionStatus) : agent.status === 'Idle';
}
