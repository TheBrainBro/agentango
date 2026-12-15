import { AlertTriangle, FileText, GitBranch, MessageCircle, PackageOpen, Search, TriangleAlert, type LucideIcon } from 'lucide-react';

import type { CoordinationItem, CoordinationKind, ItemAction } from '../types/coordination';
import { describeItemStatus, isOpen, itemActions } from './items';

const icons: Record<CoordinationKind, LucideIcon> = { message: MessageCircle, handoff: PackageOpen, review: Search, blocker: TriangleAlert };
const labels: Record<CoordinationKind, string> = { message: 'Message', handoff: 'Handoff', review: 'Review', blocker: 'Blocker' };

export type AgentSummary = { name: string; busy: boolean };

type CoordinationCardProps = {
  item: CoordinationItem;
  agents: ReadonlyMap<string, AgentSummary>;
  onAction: (itemId: string, action: ItemAction) => void;
};

export function CoordinationCard({ item, agents, onAction }: CoordinationCardProps) {
  const Icon = icons[item.kind];
  const nameOf = (id: string | null) => id ? agents.get(id)?.name ?? 'Archived agent' : 'you';
  const recipient = item.recipientId ? agents.get(item.recipientId) : undefined;
  const busy = recipient?.busy ?? false;
  const actions = itemActions(item, busy);
  return (
    <article className={`coordination-card ${isOpen(item) ? 'is-open' : ''}`} aria-label={`${labels[item.kind]} from ${nameOf(item.senderId)} to ${nameOf(item.recipientId)}`}>
      <div className="coordination-title">
        <Icon size={15} aria-hidden="true" />
        <strong>{labels[item.kind]}</strong>
        <span>{nameOf(item.senderId)} → {nameOf(item.recipientId)}</span>
        <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
      </div>
      <p className="coordination-status">{describeItemStatus(item, nameOf(item.recipientId), busy)}{item.requestedBy === 'user' && ' · Sent by you'}{item.requestedBy === 'relationship' && ' · Sent on its own'}</p>
      <p className="coordination-content">{item.content}</p>
      {(item.senderRequest || item.senderResponse) && (
        <details className="sender-response">
          <summary>Last turn of {nameOf(item.senderId)}</summary>
          {item.senderRequest && <p><strong>Asked:</strong> {item.senderRequest}</p>}
          {item.senderResponse && <p><strong>Answered:</strong> {item.senderResponse}</p>}
        </details>
      )}
      {item.artifacts.length > 0 && (
        <ul className="artifact-list" aria-label="Artifacts">
          {item.artifacts.map((artifact, index) => {
            const ArtifactIcon = artifact.kind === 'branch' ? GitBranch : FileText;
            return <li key={index}><ArtifactIcon size={14} aria-hidden="true" /><span>{artifact.title && `${artifact.title}: `}{artifact.reference}</span></li>;
          })}
        </ul>
      )}
      {isOpen(item) && item.recipientId && (item.uncommittedChanges ?? 0) > 0 && (
        <p className="coordination-warning"><AlertTriangle size={14} aria-hidden="true" /> {item.uncommittedChanges === 1 ? '1 file was' : `${item.uncommittedChanges} files were`} not committed when it was sent. An agent with its own worktree cannot see that.</p>
      )}
      {item.note && <p className="coordination-note">{item.note}</p>}
      {actions.length > 0 && (
        <div className="coordination-actions">
          {actions.map(({ action, label, primary, title }) => (
            <button key={action} type="button" className={primary ? 'primary' : undefined} title={title} onClick={() => onAction(item.id, action)}>{label}</button>
          ))}
        </div>
      )}
    </article>
  );
}
