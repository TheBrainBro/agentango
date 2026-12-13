import type { AgentData, TimelineEntry, ToolKind } from '../types/canvas';

const internalSteps = /^(hook started|hook response|init|task (started|progress|updated|notification)|thinking tokens|reasoning about the next step)$/i;

/** Hides the internal provider steps that older versions stored as activity. */
export function isVisibleEntry(entry: TimelineEntry): boolean {
  return entry.type !== 'activity' || !internalSteps.test(entry.content.trim());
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

export function entryLabel(entry: TimelineEntry): string {
  if (entry.type === 'user') return 'Your message';
  if (entry.type === 'assistant') return 'Agent response';
  if (entry.type === 'error') return 'Error';
  if (!entry.tool) return 'Activity';
  // Other tools, like the ones of an MCP server, can use "description" for a long text of their own.
  if (entry.tool.kind === 'tool' && entry.tool.name) return entry.tool.name;
  return entry.tool.description || toolLabels[entry.tool.kind] || 'Activity';
}

export type AgentStatePresentation = { label: string; tone: 'working' | 'waiting' | 'attention' | 'idle' };

const tones = { Working: 'working', Waiting: 'waiting', 'Needs attention': 'attention', Idle: 'idle' } as const;

/** Says why an agent needs attention instead of only that it does. */
export function presentAgentState({ status, sessionStatus }: Pick<AgentData, 'status' | 'sessionStatus'>): AgentStatePresentation {
  const tone = tones[status];
  if (tone !== 'attention') return { label: status, tone };
  if (sessionStatus === 'failed') return { label: 'Stopped with an error', tone };
  if (sessionStatus === 'disconnected') return { label: 'Connection lost', tone };
  if (sessionStatus === 'waiting_for_approval') return { label: 'Waiting for your approval', tone };
  return { label: status, tone };
}
