import type { AgentData } from '../types/canvas';

export function needsNewSession(agent: Pick<AgentData, 'sessionId' | 'status'>): boolean {
  return !agent.sessionId || agent.status === 'Idle';
}
