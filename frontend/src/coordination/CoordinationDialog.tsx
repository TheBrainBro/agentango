import { X } from 'lucide-react';

import { explainOneTime } from '../canvas/relationship';
import { useEscape } from '../menu/useEscape';
import type { CoordinationItem, ItemAction } from '../types/coordination';
import { CoordinationCard, type AgentSummary } from './CoordinationCard';

type CoordinationDialogProps = {
  item?: CoordinationItem;
  agents: ReadonlyMap<string, AgentSummary>;
  onAction: (itemId: string, action: ItemAction) => void;
  onClose: () => void;
};

/** What an arrow of the canvas carries. */
export function CoordinationDialog({ item, agents, onAction, onClose }: CoordinationDialogProps) {
  useEscape(onClose);

  if (!item) return null;
  return (
    <div className="overlay" onMouseDown={onClose}>
      <section className="dialog relationship-details" role="dialog" aria-modal="true" aria-labelledby="coordination-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><strong id="coordination-title">Between agents</strong><button type="button" autoFocus aria-label="Close" onClick={onClose}><X size={18} /></button></header>
        <div className="body">
          <CoordinationCard item={item} agents={agents} onAction={onAction} />
          {item.recipientId && !item.relationshipId && <p className="simulation-note">{explainOneTime(item.kind, agents.get(item.recipientId)?.name ?? 'the agent')}</p>}
        </div>
      </section>
    </div>
  );
}
