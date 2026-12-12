import { FileText, X } from 'lucide-react';

import type { AgentEdge, AgentNode } from '../types/canvas';
import { relationshipLabels } from './relationship';

type RelationshipDetailsProps = { edge: AgentEdge; agents: AgentNode[]; onClose: () => void };

export function RelationshipDetails({ edge, agents, onClose }: RelationshipDetailsProps) {
  const data = edge.data;
  if (!data) return null;
  const source = agents.find((agent) => agent.id === edge.source);
  const target = agents.find((agent) => agent.id === edge.target);
  return (
    <div className="overlay">
      <section className="dialog relationship-details" role="dialog" aria-modal="true" aria-labelledby="relationship-details-title">
        <header><div><strong id="relationship-details-title">{relationshipLabels[data.kind]}</strong><small>{source?.data.name ?? 'Unknown agent'} to {target?.data.name ?? 'Unknown agent'}</small></div><button aria-label="Close relationship details" onClick={onClose}><X size={18} /></button></header>
        <div className="body">
          <div className="relationship-meta"><span className={`relationship-kind kind-${data.kind}`}>{relationshipLabels[data.kind]}</span><span>{data.status}</span><time dateTime={data.createdAt}>{new Date(data.createdAt).toLocaleString()}</time></div>
          <section><span className="section-eyebrow">Payload</span><p>{data.summary}</p></section>
          <section><span className="section-eyebrow">Artifacts</span>{data.artifacts.length ? <ul className="artifact-list">{data.artifacts.map((artifact) => <li key={artifact}><FileText size={14} />{artifact}</li>)}</ul> : <p className="empty-state">No artifacts attached.</p>}</section>
          <p className="simulation-note">Visual relationship only. No runtime message was delivered and no external system changed.</p>
        </div>
      </section>
    </div>
  );
}
