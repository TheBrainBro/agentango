import type { ApiApproval } from '../api/contracts';
import type { AgentAction, AgentData, AgentNode, AgentStatus, TimelineEntry } from '../types/canvas';
import type { RuntimeEvent, RuntimeSession, RuntimeStatus } from './contract';
import { isBusy } from './session';

export const agentStatusByRuntimeStatus: Record<RuntimeStatus, AgentStatus> = {
  starting: 'Working',
  running: 'Working',
  waiting_for_input: 'Idle',
  waiting_for_approval: 'Blocked',
  cancelling: 'Working',
  cancelled: 'Idle',
  completed: 'Idle',
  failed: 'Blocked',
  disconnected: 'Blocked',
};

export function applyRuntimeEvent(agents: AgentNode[], event: RuntimeEvent): AgentNode[] {
  return agents.map((agent) => {
    if (agent.id !== event.agentId || agent.data.project !== event.projectId) return agent;
    const data = { ...agent.data, origin: event.origin, sessionId: event.sessionId };
    if (event.type === 'session.started') {
      // The agent still has the status of its previous session, which can be a failure.
      data.status = agentStatusByRuntimeStatus.starting;
      data.sessionStatus = 'starting';
    }
    if (event.type === 'session.status_changed') {
      data.status = agentStatusByRuntimeStatus[event.status];
      data.sessionStatus = event.status;
      // Nobody is waiting for these answers once the agent is not working. And once it works again,
      // an earlier failure of the same session no longer explains its state.
      if (isBusy({ status: data.status, sessionStatus: event.status })) data.lastFailure = undefined;
      else data.actions = data.actions?.filter((action) => !action.resolvable);
    }
    if (event.type === 'message.created') appendEntry(data, { id: event.eventId, type: event.role === 'user' ? 'user' : 'assistant', content: event.content });
    if (event.type === 'activity.reported') appendEntry(data, { id: event.eventId, type: 'activity', content: event.summary, tool: event.tool });
    if (event.type === 'session.cancelled') appendEntry(data, { id: event.eventId, type: 'activity', content: 'Conversation closed. The next message starts a new one.' });
    if (event.type === 'session.failed') {
      appendEntry(data, { id: event.eventId, type: 'error', content: event.message });
      data.lastFailure = { sessionId: event.sessionId, message: event.message, occurredAt: event.occurredAt };
    }
    if (event.type === 'approval.requested') {
      const action = approvalAction({ id: event.approvalId, title: event.title, summary: event.summary, tool: event.tool });
      data.actions = [...(data.actions ?? []).filter((current) => current.id !== action.id), action];
    }
    if (event.type === 'approval.resolved') {
      data.actions = data.actions?.filter((action) => action.id !== event.approvalId);
    }
    return { ...agent, data };
  });
}

/** Links the agent to the session that was just created. Its first events can arrive before the
 * response that creates it, and they know better: a session can already have failed. */
export function applyStartedSession(data: AgentData, session: Pick<RuntimeSession, 'id' | 'status'>, task: string): AgentData {
  if (data.sessionId === session.id) return { ...data, task };
  return { ...data, task, sessionId: session.id, sessionStatus: session.status, status: 'Working' };
}

export function approvalAction(approval: Pick<ApiApproval, 'id' | 'title' | 'summary'> & { tool?: ApiApproval['tool'] }): AgentAction {
  return { id: approval.id, kind: 'approval', title: approval.title, summary: approval.summary, age: 'Now', resolvable: true, tool: approval.tool ?? undefined };
}

function appendEntry(data: AgentData, entry: TimelineEntry): void {
  data.events = [...data.events, entry];
}
