import { presentAgentState } from '../runtime/presentation';
import type { AgentData } from '../types/canvas';

export function AgentState({ data }: { data: AgentData }) {
  const { label, tone } = presentAgentState(data);
  return <span className={`agent-state tone-${tone}`}><i aria-hidden="true" />{label}</span>;
}
