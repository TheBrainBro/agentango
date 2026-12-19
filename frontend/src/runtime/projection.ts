import { attachmentUrl } from '../api/client';
import type { ApiApproval, ApiQuestion } from '../api/contracts';
import type { AgentAction, AgentData, AgentNode, AgentStatus, QuestionRecord, TimelineEntry } from '../types/canvas';
import type { ContextUsage, RuntimeEvent, RuntimeSession, RuntimeStatus, StreamEvent } from './contract';
import { messageSummary } from './presentation';
import { isBusy } from './session';

/** After this long without its event, a message that is being sent says that it is not confirmed. */
export const UNCONFIRMED_AFTER_MS = 30_000;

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

export function applyRuntimeEvent(agents: AgentNode[], event: StreamEvent): AgentNode[] {
  // The coordination between agents has no session, and is not part of any conversation.
  if (event.sessionId === null) return agents;
  return agents.map((agent) => agent.id === event.agentId && agent.data.project === event.projectId
    ? { ...agent, data: applyEvent(agent.data, event) }
    : agent);
}

function applyEvent(current: AgentData, event: RuntimeEvent): AgentData {
  const data = { ...current, origin: event.origin, sessionId: event.sessionId };
  if (event.sessionId !== current.sessionId) {
    // The first message shows while the session starts, and its event replaces it.
    data.events = data.events.filter((entry) => entry.sending);
    // A conversation that is opened again began long before this event.
    data.historyMissing = event.sequence > 1;
    // The agent still has the status of its previous session, which can be a failure.
    data.status = agentStatusByRuntimeStatus.starting;
    data.sessionStatus = 'starting';
    data.contextUsage = undefined;
  }
  if (event.type === 'session.status_changed') {
    data.status = agentStatusByRuntimeStatus[event.status];
    data.sessionStatus = event.status;
    // Nobody is waiting for these answers once the agent is not working. And once it works again,
    // an earlier failure of the same session no longer explains its state.
    if (isBusy({ status: data.status, sessionStatus: event.status })) data.lastFailure = undefined;
    else {
      // A question can be older than the events that were loaded, and then only its card shows it.
      for (const action of data.actions ?? []) {
        if (action.kind === 'question' && action.questions && !data.events.some((entry) => entry.id === action.id)) {
          appendEntry(data, questionEntry(action.id, { questions: action.questions, status: 'pending' }));
        }
      }
      data.actions = data.actions?.filter((action) => !action.resolvable);
      data.events = data.events.map((entry) => entry.question?.status === 'pending'
        ? { ...entry, question: { ...entry.question, status: 'cancelled' } }
        : entry);
    }
  }
  // The message that this browser showed while it was on its way.
  if (event.type === 'message.created' && event.role === 'user' && event.commandId) {
    data.events = data.events.filter((entry) => entry.sending?.commandId !== event.commandId);
  }
  // A conversation that another agent began has its task here, because nobody wrote it in this browser.
  if (event.type === 'message.created' && event.role === 'user' && !data.historyMissing && !data.events.some((entry) => entry.type === 'user')) data.task = messageSummary(event.content, event.attachments);
  if (event.type === 'message.created') {
    const attachments = event.attachments?.map(({ id, name, mediaType, size }) => ({ id, name, mediaType, size, url: attachmentUrl(event.projectId, id) }));
    appendEntry(data, {
      id: event.eventId,
      type: event.role === 'user' ? 'user' : 'assistant',
      content: event.content,
      received: event.coordination,
      ...(attachments?.length ? { attachments } : {}),
      ...(event.queued ? { queue: { status: 'queued' } } : {}),
    });
  }
  if (event.type === 'message.status_changed') applyMessageStatus(data, event);
  if (event.type === 'context.reported') {
    const { usedTokens, maxTokens, percentage } = event;
    data.contextUsage = { usedTokens, maxTokens, percentage } as ContextUsage;
  }
  if (event.type === 'activity.reported') {
    appendEntry(data, {
      id: event.eventId,
      type: 'activity',
      content: event.summary,
      tool: event.tool,
      callKey: event.callId && callKey(event.sessionId, event.callId),
      // The reasoning comes complete, without a result later.
      result: event.output ? { status: 'completed', output: event.output, truncated: event.truncated ?? false } : undefined,
    });
  }
  if (event.type === 'tool.completed') {
    // The call can be older than the events that were loaded, and then there is nothing to update.
    const key = callKey(event.sessionId, event.callId);
    const { status, output, truncated } = event;
    data.events = data.events.map((entry) => entry.callKey === key ? { ...entry, result: { status, output, truncated } } : entry);
  }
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
  if (event.type === 'question.requested') {
    const action = questionAction({ id: event.questionId, questions: event.questions });
    data.actions = [...(data.actions ?? []).filter((current) => current.id !== action.id), action];
    appendEntry(data, questionEntry(event.questionId, { questions: event.questions, status: 'pending' }));
  }
  if (event.type === 'question.resolved') {
    const questions = data.actions?.find((action) => action.id === event.questionId)?.questions;
    // The request can be older than the events that were loaded.
    if (questions && !data.events.some((entry) => entry.id === event.questionId)) {
      appendEntry(data, questionEntry(event.questionId, { questions, status: 'pending' }));
    }
    const { resolution: status, answers, response } = event;
    data.events = data.events.map((entry) => entry.id === event.questionId && entry.question
      ? { ...entry, question: { ...entry.question, status, answers, response } }
      : entry);
    data.actions = data.actions?.filter((action) => action.id !== event.questionId);
  }
  return data;
}

/** Links the agent to the session that was just created. Its first events can arrive before the
 * response that creates it, and they know better: a session can already have failed. */
export function applyStartedSession(data: AgentData, session: Pick<RuntimeSession, 'id' | 'status'>, task: string): AgentData {
  if (data.sessionId === session.id) return { ...data, task };
  return { ...data, task, sessionId: session.id, sessionStatus: session.status, status: 'Working', events: data.events.filter((entry) => entry.sending), historyMissing: false, contextUsage: undefined };
}

/** Shows a conversation of the history as the current one. Its event can arrive before the response
 * that reopens it, and then there is nothing to change. */
export function applyReopenedSession(data: AgentData, session: Pick<RuntimeSession, 'id' | 'status' | 'origin'> & { contextUsage?: ContextUsage | null }): AgentData {
  if (data.sessionId === session.id && data.sessionStatus !== 'cancelled') return data;
  return { ...data, sessionId: session.id, sessionStatus: session.status, origin: session.origin, status: agentStatusByRuntimeStatus[session.status], events: [], historyMissing: true, contextUsage: session.contextUsage ?? undefined };
}

/** The timeline of a whole conversation of an agent. */
export function conversationEntries(data: AgentData, events: RuntimeEvent[]): TimelineEntry[] {
  return events.reduce(applyEvent, { ...data, sessionId: events[0]?.sessionId, events: [], actions: [] }).events;
}

/** Completes the current conversation with all of its events. */
export function applyHistory(data: AgentData, sessionId: string, events: RuntimeEvent[]): AgentData {
  if (data.sessionId !== sessionId) return data;
  const entries = conversationEntries(data, events);
  const loaded = new Set(entries.map((entry) => entry.id));
  // Something can have arrived while the others were loading.
  const sent = new Set(events.flatMap((event) => event.type === 'message.created' && event.commandId ? [event.commandId] : []));
  const later = data.events.filter((entry) => !loaded.has(entry.id) && !(entry.sending && sent.has(entry.sending.commandId)));
  const first = entries.find((entry) => entry.type === 'user');
  const task = first ? messageSummary(first.content, first.attachments) : data.task;
  return { ...data, task, events: [...entries, ...later], historyMissing: false };
}

/** Shows a message of the user at once, until the backend writes it. */
export function addSendingMessage(data: AgentData, commandId: string, content: string, attachments: File[] = []): AgentData {
  // The files are only named here: the real message brings them.
  const names = attachments.map((file) => file.name).join(', ');
  const text = [content, names && `Files: ${names}`].filter(Boolean).join('\n');
  return { ...data, events: [...data.events, { id: `sending:${commandId}`, type: 'user', content: text, sending: { commandId, status: 'sending' } }] };
}

/** A message that takes long to be confirmed. It stays, because it can still arrive. */
export function markMessageUnconfirmed(data: AgentData, commandId: string): AgentData {
  if (!data.events.some((entry) => entry.sending?.commandId === commandId)) return data;
  return { ...data, events: data.events.map((entry) => entry.sending?.commandId === commandId ? { ...entry, sending: { commandId, status: 'unconfirmed' } } : entry) };
}

/** Takes back a message that the backend refused. */
export function dropSendingMessage(data: AgentData, commandId: string): AgentData {
  if (!data.events.some((entry) => entry.sending?.commandId === commandId)) return data;
  return { ...data, events: data.events.filter((entry) => entry.sending?.commandId !== commandId) };
}

/** Marks an approval or question while its answer is on its way, which hides it, or shows it again
 * with `undefined`. Only that action changes, so it never undoes what happened to the others. */
export function markApplying(data: AgentData, actionId: string, resolution: AgentAction['applying']): AgentData {
  if (!data.actions?.some((action) => action.id === actionId)) return data;
  return { ...data, actions: data.actions.map((action) => action.id === actionId ? { ...action, applying: resolution } : action) };
}

/** Shows a session status that the user caused, before its event. With `from`, only while the
 * session still has that status, so a later event or action is never undone. */
export function showSessionStatus(data: AgentData, sessionId: string, to: RuntimeStatus, from?: RuntimeStatus): AgentData {
  if (data.sessionId !== sessionId || (from !== undefined && data.sessionStatus !== from)) return data;
  return { ...data, sessionStatus: to, status: agentStatusByRuntimeStatus[to] };
}

/** Settles a lost answer about an action with what the backend has: it is gone if the backend
 * resolved it, and shows again only if it still waits. */
export function settleAction(data: AgentData, actionId: string, stillWaits: boolean): AgentData {
  return stillWaits ? markApplying(data, actionId, undefined) : removeAction(data, actionId);
}

/** The approvals and questions that still wait for the user: an answered one is gone at once. */
export function pendingActions(data: Pick<AgentData, 'actions'>): AgentAction[] {
  return data.actions?.filter((action) => !action.applying) ?? [];
}

/** An approval or question that the backend already resolved: its event confirms it later. */
export function removeAction(data: AgentData, actionId: string): AgentData {
  const action = data.actions?.find((current) => current.id === actionId);
  if (!action) return data;
  const next = { ...data, actions: data.actions?.filter((current) => current !== action) };
  // A question can be older than the events that were loaded, and its answer goes in its entry.
  if (action.questions && !data.events.some((entry) => entry.id === actionId)) {
    appendEntry(next, questionEntry(actionId, { questions: action.questions, status: 'pending' }));
  }
  return next;
}

export function approvalAction(approval: Pick<ApiApproval, 'id' | 'title' | 'summary'> & { tool?: ApiApproval['tool'] }): AgentAction {
  return { id: approval.id, kind: 'approval', title: approval.title, summary: approval.summary, age: 'Now', resolvable: true, tool: approval.tool ?? undefined };
}

export function questionAction({ id, questions }: Pick<ApiQuestion, 'id' | 'questions'>): AgentAction {
  const [first, ...others] = questions;
  const summary = others.length > 0
    ? `And ${others.length} more ${others.length === 1 ? 'question' : 'questions'}`
    : first?.options.map((option) => option.label).join(' · ') ?? '';
  return { id, kind: 'question', title: first?.question ?? 'The agent has a question', summary, age: 'Now', resolvable: true, questions };
}

function questionEntry(id: string, question: QuestionRecord): TimelineEntry {
  return { id, type: 'question', content: question.questions.map((item) => item.question).join('\n'), question };
}

/** A queued message goes where the agent received it, or where it learned that it never will. One
 * that the user withdrew leaves the conversation. */
function applyMessageStatus(data: AgentData, event: Extract<RuntimeEvent, { type: 'message.status_changed' }>): void {
  // The message can be older than the events that were loaded.
  const message = data.events.find((entry) => entry.id === event.messageEventId);
  if (!message) return;
  data.events = data.events.filter((entry) => entry !== message);
  const { queue: _queue, ...received } = message;
  if (event.status === 'discarded') appendEntry(data, { ...received, queue: { status: 'discarded', reason: event.reason } });
  else if (event.status === 'delivered') appendEntry(data, received);
}

function callKey(sessionId: string, callId: string): string {
  return `${sessionId}/${callId}`;
}

function appendEntry(data: AgentData, entry: TimelineEntry): void {
  data.events = [...data.events, entry];
}
