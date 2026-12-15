import { Pause, Play, Trash2, X } from 'lucide-react';

import { CoordinationCard, type AgentSummary } from '../coordination/CoordinationCard';
import { useEscape } from '../menu/useEscape';
import type { CoordinationItem, ItemAction, Relationship } from '../types/coordination';
import { describeRelationship, explainDelivery, relationshipLabels } from './relationship';

// The latest ones are enough to see what it does. The rest is in the Handoff tab of each agent.
const SHOWN_RUNS = 5;

type LastingRelationshipDetailsProps = {
  relationship: Relationship;
  /** What it sent, the latest first. */
  runs: CoordinationItem[];
  agents: ReadonlyMap<string, AgentSummary>;
  busy: boolean;
  onPause: (paused: boolean) => void;
  onDelete: () => void;
  onAction: (itemId: string, action: ItemAction) => void;
  onClose: () => void;
};

/** A relationship that sends after each turn of its source: what it asks, and what it sent. */
export function LastingRelationshipDetails({ relationship, runs, agents, busy, onPause, onDelete, onAction, onClose }: LastingRelationshipDetailsProps) {
  useEscape(onClose);

  const source = agents.get(relationship.sourceId)?.name ?? 'Unknown agent';
  const target = agents.get(relationship.targetId)?.name ?? 'Unknown agent';
  return (
    <div className="overlay" onMouseDown={onClose}>
      <section className="dialog relationship-details" role="dialog" aria-modal="true" aria-labelledby="lasting-relationship-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><strong id="lasting-relationship-title">{relationshipLabels[relationship.kind]}{relationship.paused && ' · Paused'}</strong><small>From {source} to {target}</small></div><button type="button" autoFocus aria-label="Close relationship details" onClick={onClose}><X size={18} /></button></header>
        <div className="body">
          <div className="relationship-meta"><span>{describeRelationship(relationship.kind, source, target)}</span><time dateTime={relationship.createdAt}>{new Date(relationship.createdAt).toLocaleString()}</time></div>
          <section><span className="section-eyebrow">Instructions</span><p className="relationship-instructions">{relationship.instructions}</p></section>
          <p className="simulation-note">{relationship.paused ? `Paused: ${target} gets nothing until you resume it.` : explainDelivery(relationship.kind, target, source, true)}</p>
          <section className="relationship-runs" aria-label="Latest runs">
            <span className="section-eyebrow">Latest runs</span>
            {runs.length === 0 ? <p className="empty-state">Nothing sent yet. It runs when {source} finishes its next turn.</p> : runs.slice(0, SHOWN_RUNS).map((item) => <CoordinationCard key={item.id} item={item} agents={agents} onAction={onAction} />)}
          </section>
          <div className="dialog-actions">
            <button type="button" className="danger-ghost" disabled={busy} onClick={onDelete} title="What it already sent goes on."><Trash2 size={15} aria-hidden="true" /> Delete relationship</button>
            <button type="button" disabled={busy} onClick={() => onPause(!relationship.paused)}>{relationship.paused ? <><Play size={15} aria-hidden="true" /> Resume</> : <><Pause size={15} aria-hidden="true" /> Pause</>}</button>
          </div>
        </div>
      </section>
    </div>
  );
}
