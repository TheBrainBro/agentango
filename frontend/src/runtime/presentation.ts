import type { AgentData } from '../types/canvas';

export type RuntimeEventPresentation = { label: string; content: string };

export function presentRuntimeEvent(event: string): RuntimeEventPresentation | null {
  if (/^(hook started|hook response|init)$/i.test(event.trim())) return null;
  if (/^Simulated session initialized$/i.test(event)) return { label: 'Session', content: 'Started' };
  if (event.startsWith('You: ')) return { label: 'Your message', content: event.slice(5) };
  if (event.startsWith('Agent: ')) return { label: 'Agent response', content: event.slice(7) };
  if (event.startsWith('Failed: ')) return { label: 'Error', content: event.slice(8) };
  return { label: 'Activity', content: event };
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
