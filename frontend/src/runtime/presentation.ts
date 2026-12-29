import type { AgentData, TimelineEntry, ToolCall, ToolKind } from '../types/canvas';
import { isImage } from '../conversation/attachments';
import { needsNewSession } from './session';

const internalSteps = /^(hook started|hook response|init|task (started|progress|updated|notification)|thinking tokens|commands changed|permission check status|vcs state changed|code change published|reasoning about the next step)$/i;

/** Hides the internal provider steps that older versions stored as activity, and the questions that
 * are still above the composer. */
export function isVisibleEntry(entry: TimelineEntry): boolean {
  if (entry.question?.status === 'pending') return false;
  return entry.type !== 'activity' || !internalSteps.test(entry.content.trim());
}

/** What the chat shows: the current conversation, or nothing once the user closes it. */
export function currentEntries({ events, sessionStatus }: Pick<AgentData, 'events' | 'sessionStatus'>): TimelineEntry[] {
  return sessionStatus === 'cancelled' ? [] : events.filter(isVisibleEntry);
}

/** What a message says, or how many files it has when it has no text. */
export function messageSummary(content: string, attachments: readonly ({ type: string } | { mediaType: string })[] = []): string {
  if (content || attachments.length === 0) return content;
  const count = attachments.length;
  if (attachments.every(isImage)) return count === 1 ? 'Image' : `${count} images`;
  return count === 1 ? 'File' : `${count} files`;
}

/** The task of the open session, or null when the agent can take a new one. */
export function currentTask(data: AgentData): string | null {
  return data.status === 'Idle' && needsNewSession(data) ? null : data.task;
}

/** From here on, the provider will soon summarize the conversation by itself, or run out of room. */
export const CONTEXT_ALMOST_FULL_PERCENTAGE = 80;
/** From here on, the context ring turns yellow, so the user sees the limit coming. */
export const CONTEXT_FILLING_PERCENTAGE = 50;

/** How the context ring is colored: unknown, roomy, filling up or almost full. */
export type ContextLevel = 'unknown' | 'low' | 'medium' | 'high';

export type ContextPresentation = {
  label: string;
  /** The tokens, or why there is no number. */
  detail: string;
  almostFull: boolean;
  /** How much of the ring is filled, from 0 to 1, or null when the provider did not report it. */
  fill: number | null;
  level: ContextLevel;
  /** What the user can do about it, when it is almost full. */
  hint?: string;
};

/** How full the context of the open conversation is, or null without one. What the provider did
 * not report is unavailable: it is never estimated. */
export function presentContextUsage(data: Pick<AgentData, 'provider' | 'sessionId' | 'sessionStatus' | 'status' | 'contextUsage'>): ContextPresentation | null {
  if (!data.sessionId || needsNewSession(data)) return null;
  const usage = data.contextUsage;
  if (!usage || usage.percentage === null) {
    const detail = usage ? `${data.provider} did not say how full the context is.` : 'It is known after the first turn ends.';
    return { label: 'Context unavailable', detail, almostFull: false, fill: null, level: 'unknown' };
  }
  const percentage = Math.round(usage.percentage);
  const detail = `${formatTokens(usage.usedTokens)} of ${formatTokens(usage.maxTokens)} tokens, after the last turn.`;
  const fill = Math.min(Math.max(usage.percentage / 100, 0), 1);
  if (usage.percentage < CONTEXT_ALMOST_FULL_PERCENTAGE) {
    const level = usage.percentage < CONTEXT_FILLING_PERCENTAGE ? 'low' : 'medium';
    return { label: `Context ${percentage}%`, detail, almostFull: false, fill, level };
  }
  const hint = data.provider === 'Claude Code'
    ? 'Start a new conversation, or send /compact to summarize this one.'
    : 'Start a new conversation to keep working with room to spare.';
  return { label: `Context ${percentage}%, almost full`, detail, almostFull: true, fill, level: 'high', hint };
}

function formatTokens(tokens: number): string {
  return tokens.toLocaleString('en-US');
}

/** What the agent does right now, or null when it is not working. */
export function progressLabel({ status, sessionStatus }: Pick<AgentData, 'status' | 'sessionStatus'>, lastEntry?: TimelineEntry): string | null {
  if (status !== 'Working' || sessionStatus === 'cancelling') return null;
  return lastEntry?.tool && lastEntry.tool.kind !== 'reasoning' ? 'Working…' : 'Thinking…';
}

const toolLabels: Record<ToolKind, string> = {
  command: 'Command',
  read: 'Read file',
  edit: 'Edit file',
  search: 'Search',
  web: 'Web',
  agent: 'Subagent',
  reasoning: 'Reasoning',
  tool: 'Tool',
};

const receivedLabels = { message: 'Message', handoff: 'Handoff', review: 'Review request', blocker: 'Blocker' };

export function entryLabel(entry: TimelineEntry): string {
  if (entry.received) return `${receivedLabels[entry.received.kind]} from ${entry.received.senderName}`;
  if (entry.type === 'user') return 'Your message';
  if (entry.type === 'assistant') return 'Agent response';
  if (entry.type === 'error') return 'Error';
  if (entry.type === 'question') return 'Question';
  if (!entry.tool) return 'Activity';
  // Other tools, like the ones of an MCP server, can use "description" for a long text of their own.
  if (entry.tool.kind === 'tool' && entry.tool.name) return entry.tool.name;
  return entry.tool.description || toolLabels[entry.tool.kind] || 'Activity';
}

export type AgentStatePresentation = { label: string; tone: 'working' | 'blocked' | 'idle' };

const tones = { Working: 'working', Blocked: 'blocked', Idle: 'idle' } as const;

/** Says why an agent is blocked instead of only that it is. */
export function presentAgentState({ status, sessionStatus, lastFailure, sessionId, actions }: Pick<AgentData, 'status' | 'sessionStatus' | 'lastFailure' | 'sessionId' | 'actions'>): AgentStatePresentation {
  const tone = tones[status];
  if (tone !== 'blocked') return { label: status, tone };
  // A conversation that can continue after an error is disconnected, with the failure.
  if (sessionStatus === 'failed' || (sessionStatus === 'disconnected' && lastFailure && lastFailure.sessionId === sessionId)) return { label: 'Stopped with an error', tone };
  if (sessionStatus === 'disconnected') return { label: 'Connection lost', tone };
  if (sessionStatus === 'waiting_for_approval') {
    // A question and an approval share the status, and both can be pending at once.
    const asksOnly = actions?.some((action) => action.kind === 'question') && !actions.some((action) => action.kind === 'approval' && action.resolvable);
    return { label: asksOnly ? 'Waiting for your answer' : 'Waiting for your approval', tone };
  }
  return { label: status, tone };
}

/** One line for the card of an agent: what it does now, or what it waits for. */
export function presentActivity(data: AgentData): string {
  if (data.status === 'Blocked') {
    const { label } = presentAgentState(data);
    return label === data.status ? 'Needs your attention' : label;
  }
  if (data.status === 'Idle') return needsNewSession(data) ? 'Ready when you are' : 'Waiting for your next message';
  if (data.sessionStatus === 'cancelling') return 'Stopping…';
  const tool = data.events.filter(isVisibleEntry).at(-1)?.tool;
  return tool && tool.kind !== 'reasoning' ? describeTool(tool) : 'Thinking…';
}

function describeTool({ kind, name, detail, description }: ToolCall): string {
  const firstLine = detail.trim().split('\n')[0];
  const fileName = firstLine.split(/[\\/]/).at(-1);
  if (kind === 'read') return `Reading ${fileName || 'a file'}`;
  if (kind === 'edit') return `Editing ${fileName || 'a file'}`;
  if (kind === 'search') return firstLine ? `Searching for ${firstLine}` : 'Searching';
  if (kind === 'web') {
    if (!firstLine) return 'Browsing the web';
    // A web search has a query instead of an address.
    return /^https?:\/\//.test(firstLine) ? `Browsing ${firstLine.replace(/^https?:\/\//, '')}` : `Searching the web for ${firstLine}`;
  }
  if (kind === 'agent') return description ? `Subagent: ${description}` : 'Working with a subagent';
  // A command is easier to recognize by what the agent says that it is for.
  if (kind === 'command') return description || (firstLine ? `Running ${firstLine}` : 'Running a command');
  return name ? `Using ${name}` : 'Working…';
}
