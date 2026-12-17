import { ExternalLink, PackageOpen } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { TaskConversationToggle } from '../agents/TaskConversationToggle';
import { CoordinationCard, type AgentSummary } from '../coordination/CoordinationCard';
import { itemsOf, receivesTasks } from '../coordination/items';
import type { CoordinationItem, ItemAction, Relationship, TaskClaim } from '../types/coordination';

export type CoordinationProps = {
  items: CoordinationItem[];
  claims: TaskClaim[];
  relationships: Relationship[];
  agents: ReadonlyMap<string, AgentSummary>;
  onItemAction: (itemId: string, action: ItemAction) => void;
  onReleaseClaim: (claimId: string) => void;
  /** Resolves with what GitHub could not confirm, or null. Rejects when the issue cannot be claimed. */
  onClaimIssue: (agentId: string, issue: number) => Promise<string | null>;
};

/** What an agent sent and received, and the issues that only it works on. */
type HandoffTabProps = CoordinationProps & {
  agentId: string;
  newConversationPerTask: boolean;
  onTaskConversationsChange: (newConversationPerTask: boolean) => void;
};

export function HandoffTab({ agentId, newConversationPerTask, onTaskConversationsChange, items, claims, relationships, agents, onItemAction, onReleaseClaim, onClaimIssue }: HandoffTabProps) {
  const own = itemsOf(items, agentId);
  const issues = claims.filter((claim) => claim.agentId === agentId);
  // Only useful to an agent that receives tasks, and still shown while it is on, to turn it off.
  const showsTasks = newConversationPerTask || receivesTasks(agentId, relationships, items);
  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Handoff">
      {showsTasks && (
        <section>
          <span className="section-eyebrow">Tasks</span>
          <TaskConversationToggle checked={newConversationPerTask} onChange={onTaskConversationsChange} />
        </section>
      )}
      <section>
        <span className="section-eyebrow">Claimed issues</span>
        {issues.length > 0 && (
          <ul className="claim-list">
            {issues.map((claim) => (
              <li key={claim.id}>
                {claim.url
                  ? <a className="claim-link" href={claim.url} target="_blank" rel="noreferrer" title={claim.title || undefined}><strong>#{claim.issue}</strong>{claim.title && <span>{claim.title}</span>}<ExternalLink size={12} aria-hidden="true" /></a>
                  : <strong>#{claim.issue}</strong>}
                <button type="button" title="Let another agent work on it" aria-label={`Release #${claim.issue}`} onClick={() => onReleaseClaim(claim.id)}>Release</button>
              </li>
            ))}
          </ul>
        )}
        <ClaimForm key={agentId} onClaim={(issue) => onClaimIssue(agentId, issue)} />
      </section>
      {own.map((item) => <CoordinationCard key={item.id} item={item} agents={agents} onAction={onItemAction} />)}
      {own.length === 0 && (
        <section className="environment-empty">
          <span className="environment-empty-icon"><PackageOpen size={20} /></span>
          <h2>Nothing sent or received</h2>
          <p>Connect two agents on the canvas to send work from one to the other. They can also ask for it themselves, and you decide.</p>
        </section>
      )}
    </div>
  );
}

function ClaimForm({ onClaim }: { onClaim: (issue: number) => Promise<string | null> }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; problem: boolean } | null>(null);
  const issue = Number(value);
  const valid = Number.isInteger(issue) && issue >= 1;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setNotice(null);
    onClaim(issue)
      .then((warning) => {
        setValue('');
        if (warning) setNotice({ text: warning, problem: false });
      })
      .catch((error: unknown) => setNotice({ text: error instanceof Error ? error.message : 'The issue could not be claimed.', problem: true }))
      .finally(() => setBusy(false));
  };
  return (
    <form className="claim-form" onSubmit={submit}>
      <input type="number" min={1} inputMode="numeric" placeholder="Issue number" aria-label="Issue number" value={value} onChange={(event) => setValue(event.target.value.replace(/^#/, ''))} />
      <button type="submit" disabled={!valid || busy}>{busy ? 'Claiming…' : 'Claim'}</button>
      {notice && <p className={notice.problem ? 'claim-notice is-problem' : 'claim-notice'} role={notice.problem ? 'alert' : 'status'}>{notice.text}</p>}
    </form>
  );
}
