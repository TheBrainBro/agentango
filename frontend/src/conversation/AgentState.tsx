import { presentAgentState } from '../runtime/presentation';
import type { AgentData } from '../types/canvas';

/** A colored dot, only while the agent works or needs the user. The reason is in its tooltip.
 * Screen readers always get the state. */
export function AgentState({ data }: { data: AgentData }) {
  const { label, tone } = presentAgentState(data);
  if (tone === 'waiting' || tone === 'idle') return <span className="sr-only">{label}</span>;
  return <span className={`agent-state tone-${tone}`} title={label}><span className="sr-only">{label}</span></span>;
}
