import type { Ref } from 'react';

import type { AgentAction } from '../types/canvas';

type PendingApprovalProps = {
  approval: AgentAction;
  highlighted: boolean;
  ref?: Ref<HTMLElement>;
  onResolve: (resolution: 'approved' | 'rejected') => void;
};

export function PendingApproval({ approval, highlighted, ref, onResolve }: PendingApprovalProps) {
  const { tool, applying } = approval;
  return (
    <section ref={ref} className={`pending-approval ${highlighted ? 'highlighted' : ''}`} aria-label="Approval required">
      <strong>{approval.title}</strong>
      {tool?.description && <p>{tool.description}</p>}
      {tool?.detail
        ? <pre className={`terminal ${tool.kind === 'command' ? 'is-command' : ''}`} tabIndex={0} aria-label="Requested action"><code>{tool.detail}</code></pre>
        // Without a detail, the summary only repeats the description.
        : !tool?.description && <p>{approval.summary}</p>}
      <div className="pending-approval-actions">
        <button type="button" disabled={applying !== undefined} onClick={() => onResolve('rejected')}>{applying === 'rejected' ? 'Rejecting…' : 'Reject'}</button>
        <button type="button" className="primary" disabled={applying !== undefined} onClick={() => onResolve('approved')}>{applying === 'approved' ? 'Approving…' : 'Approve'}</button>
      </div>
    </section>
  );
}
