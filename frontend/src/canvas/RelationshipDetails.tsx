import { FileText, Trash2, X } from 'lucide-react';

import { useEscape } from '../menu/useEscape';
import type { AgentEdge, AgentNode } from '../types/canvas';
import { describeRelationship, relationshipLabels } from './relationship';

type RelationshipDetailsProps = { edge: AgentEdge; agents: AgentNode[]; onDelete: () => void; onClose: () => void };

export function RelationshipDetails({ edge, agents, onDelete, onClose }: RelationshipDetailsProps) {
  useEscape(onClose);

  const data = edge.data;
  if (!data) return null;
  const nameOf = (id: string) => agents.find((agent) => agent.id === id)?.data.name ?? 'Unknown agent';
  return (
    <div className="overlay" onMouseDown={onClose}>
      <section className="dialog relationship-details" role="dialog" aria-modal="true" aria-labelledby="relationship-details-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><strong id="relationship-details-title">{relationshipLabels[data.kind]}</strong><small>From {nameOf(edge.source)} to {nameOf(edge.target)}</small></div><button type="button" autoFocus aria-label="Close relationship details" onClick={onClose}><X size={18} /></button></header>
        <div className="body">
          <div className="relationship-meta"><span>{describeRelationship(data.kind, nameOf(edge.source), nameOf(edge.target))}</span><time dateTime={data.createdAt}>{new Date(data.createdAt).toLocaleString()}</time></div>
          <section><span className="section-eyebrow">Summary</span><p>{data.summary}</p></section>
          <section><span className="section-eyebrow">Artifacts</span>{data.artifacts.length ? <ul className="artifact-list">{data.artifacts.map((artifact) => <li key={artifact}><FileText size={14} />{artifact}</li>)}</ul> : <p className="empty-state">No artifacts attached.</p>}</section>
          <p className="simulation-note">Only a drawing for now: agents did not receive it.</p>
          <div className="dialog-actions"><button type="button" className="danger-ghost" onClick={onDelete}><Trash2 size={15} aria-hidden="true" /> Delete relationship</button></div>
        </div>
      </section>
    </div>
  );
}
