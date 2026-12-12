export type RuntimeEventPresentation = { label: string; content: string };

export function presentRuntimeEvent(event: string): RuntimeEventPresentation | null {
  if (/^(hook started|hook response|init)$/i.test(event.trim())) return null;
  if (/^Simulated session initialized$/i.test(event)) return { label: 'Session', content: 'Started' };
  if (event.startsWith('You: ')) return { label: 'Your message', content: event.slice(5) };
  if (event.startsWith('Agent: ')) return { label: 'Agent response', content: event.slice(7) };
  if (event.startsWith('Failed: ')) return { label: 'Error', content: event.slice(8) };
  return { label: 'Activity', content: event };
}
