import { Gauge } from 'lucide-react';

import { presentContextUsage } from '../runtime/presentation';
import type { AgentData } from '../types/canvas';

/** How full the context of the open conversation is, with what to do when it is almost full. */
export function ContextUsage({ data }: { data: AgentData }) {
  const context = presentContextUsage(data);
  if (!context) return null;
  return (
    <span className={`context-usage${context.almostFull ? ' almost-full' : ''}`}>
      <span className="context-usage-label" title={context.detail}><Gauge size={14} aria-hidden="true" /> {context.label}</span>
      {context.hint && <span className="context-usage-hint">{context.hint}</span>}
    </span>
  );
}
