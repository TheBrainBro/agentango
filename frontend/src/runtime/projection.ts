import type { ApiApproval } from '../api/contracts';
import type { AgentAction, AgentNode, AgentStatus } from '../types/canvas';
import type { RuntimeEvent, RuntimeStatus } from './contract';
import { isSessionEnded } from './session';

export const agentStatusByRuntimeStatus: Record<RuntimeStatus, AgentStatus> = {
  starting: 'Working',
  running: 'Working',
  waiting_for_input: 'Waiting',
  waiting_for_approval: 'Needs attention',
  cancelling: 'Working',
  cancelled: 'Idle',
  completed: 'Idle',
  failed: 'Needs attention',
  disconnected: 'Needs attention',
};

export function applyRuntimeEvent(agents: AgentNode[], event: RuntimeEvent): AgentNode[] {
  return agents.map((agent) => {
    if (agent.id !== event.agentId || agent.data.project !== event.projectId) return agent;
    const data = { ...agent.data, origin: event.origin, sessionId: event.sessionId };
    if (event.type === 'session.status_changed') {
      data.status = agentStatusByRuntimeStatus[event.status];
      data.sessionStatus = event.status;
      // Nobody is waiting for these answers once the session ended.
      if (isSessionEnded(event.status)) data.actions = data.actions?.filter((action) => !action.resolvable);
    }
    if (event.type === 'message.created') appendTransientEvent(data, `${event.role === 'user' ? 'You' : 'Agent'}: ${event.content}`);
    if (event.type === 'activity.reported') appendTransientEvent(data, event.summary);
    if (event.type === 'session.cancelled') appendTransientEvent(data, 'Session cancelled');
    if (event.type === 'session.failed') {
      appendTransientEvent(data, `Failed: ${event.message}`);
      data.lastFailure = { sessionId: event.sessionId, message: event.message, occurredAt: event.occurredAt };
    }
    if (event.type === 'approval.requested') {
      const action = approvalAction({ id: event.approvalId, title: event.title, summary: event.summary });
      data.actions = [...(data.actions ?? []).filter((current) => current.id !== action.id), action];
    }
    if (event.type === 'approval.resolved') {
      data.actions = data.actions?.filter((action) => action.id !== event.approvalId);
    }
    return { ...agent, data };
  });
}

export function approvalAction(approval: Pick<ApiApproval, 'id' | 'title' | 'summary'>): AgentAction {
  return { id: approval.id, kind: 'approval', title: approval.title, summary: approval.summary, age: 'Now', resolvable: true };
}

function appendTransientEvent(data: AgentNode['data'], event: string): void {
  data.events = [...data.events, event];
}
