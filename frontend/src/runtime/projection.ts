import type { AgentAction, AgentNode, AgentStatus } from '../types/canvas';
import type { RuntimeEvent, RuntimeStatus } from './contract';

const statusMap: Record<RuntimeStatus, AgentStatus> = {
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
      data.status = statusMap[event.status];
      data.sessionStatus = event.status;
    }
    if (event.type === 'message.created') appendTransientEvent(data, `${event.role === 'user' ? 'You' : 'Agent'}: ${event.content}`);
    if (event.type === 'activity.reported') appendTransientEvent(data, event.summary);
    if (event.type === 'session.cancelled') appendTransientEvent(data, 'Session cancelled');
    if (event.type === 'session.failed') appendTransientEvent(data, `Failed: ${event.message}`);
    if (event.type === 'approval.requested') {
      const action: AgentAction = { id: event.approvalId, kind: 'approval', title: event.title, summary: event.summary, age: 'Now', resolvable: true };
      data.actions = [...(data.actions ?? []), action];
      data.runtimeActionIds = [...(data.runtimeActionIds ?? []), event.approvalId];
    }
    if (event.type === 'approval.resolved') {
      data.actions = data.actions?.filter((action) => action.id !== event.approvalId);
      data.runtimeActionIds = data.runtimeActionIds?.filter((id) => id !== event.approvalId);
    }
    return { ...agent, data };
  });
}

function appendTransientEvent(data: AgentNode['data'], event: string): void {
  data.events = [...data.events, event];
  data.runtimeEventCount = (data.runtimeEventCount ?? 0) + 1;
}
