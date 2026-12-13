import type { AgentData, TimelineEntry, ToolKind } from '../types/canvas';

/** Internal provider steps that older versions stored as activity. */
export function isVisibleEntry(entry: TimelineEntry): boolean {
  return entry.type !== 'activity' || !/^(hook started|hook response|init)$/i.test(entry.content.trim());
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
