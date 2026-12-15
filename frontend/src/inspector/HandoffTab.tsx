import { PackageOpen } from 'lucide-react';

import { CoordinationCard, type AgentSummary } from '../coordination/CoordinationCard';
import { itemsOf } from '../coordination/items';
import type { CoordinationItem, ItemAction, TaskClaim } from '../types/coordination';

export type CoordinationProps = {
  items: CoordinationItem[];
  claims: TaskClaim[];
  agents: ReadonlyMap<string, AgentSummary>;
  onItemAction: (itemId: string, action: ItemAction) => void;
  onReleaseClaim: (claimId: string) => void;
};

/** What an agent sent and received, and the issues that only it works on. */
export function HandoffTab({ agentId, items, claims, agents, onItemAction, onReleaseClaim }: CoordinationProps & { agentId: string }) {
  const own = itemsOf(items, agentId);
  const issues = claims.filter((claim) => claim.agentId === agentId);
  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Handoff">
      {issues.length > 0 && (
        <section>
          <span className="section-eyebrow">Claimed issues</span>
          <ul className="claim-list">
            {issues.map((claim) => (
              <li key={claim.id}>
                <strong>#{claim.issue}</strong>
                <button type="button" title="Let another agent work on it" aria-label={`Release #${claim.issue}`} onClick={() => onReleaseClaim(claim.id)}>Release</button>
              </li>
            ))}
          </ul>
        </section>
      )}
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
