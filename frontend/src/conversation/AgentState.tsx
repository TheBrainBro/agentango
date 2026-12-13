import { presentAgentState } from '../runtime/presentation';
import type { AgentData } from '../types/canvas';

/** A colored dot. The reason is in its tooltip and for screen readers. */
export function AgentState({ data }: { data: AgentData }) {
  const { label, tone } = presentAgentState(data);
  return <span className={`agent-state tone-${tone}`} title={label}><span className="sr-only">{label}</span></span>;
}
