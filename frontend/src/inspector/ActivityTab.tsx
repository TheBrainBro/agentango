import { Activity, Send } from 'lucide-react';
import type { FormEvent } from 'react';

import type { AgentNode } from '../types/canvas';
import { presentRuntimeEvent } from '../runtime/presentation';
import { needsNewSession } from '../runtime/session';

type ActivityTabProps = {
  agent: AgentNode;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
  onResolveApproval: (approvalId: string, resolution: 'approved' | 'rejected') => void;
};

export function ActivityTab({
  agent,
  draft,
  onDraftChange,
  onSubmit,
  onResolveApproval,
}: ActivityTabProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim()) onSubmit();
  };

  const startsNewSession = needsNewSession(agent.data);
  const visibleEvents = agent.data.events.flatMap((event, index) => {
    const presentation = presentRuntimeEvent(event);
    return presentation ? [{ key: `${event}-${index}`, presentation }] : [];
  });
  const approvals = agent.data.actions?.filter((action) => action.kind === 'approval' && action.resolvable) ?? [];
  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Activity">
      <section className="agent-definition">
        <span className="section-eyebrow">Current task</span>
        <p>{agent.data.status === 'Idle' ? 'Ready for a new task.' : agent.data.task}</p>
      </section>
      <section>
        <span className="section-eyebrow">Recent activity</span>
        <ol className="activity-timeline">
          {visibleEvents.map(({ key, presentation }) => (
            <li className="timeline-entry" key={key}>
              <span className="timeline-icon"><Activity size={13} /></span>
              <span>
                <small>{presentation.label}</small>
                {presentation.content}
              </span>
            </li>
          ))}
          {visibleEvents.length === 0 && <li className="empty-state">No activity yet.</li>}
        </ol>
      </section>
      {approvals.map((approval) => <section className="focus-context action-approval" key={approval.id}><strong>{approval.title}</strong><span>{approval.summary}</span><div className="focus-context-actions"><button onClick={() => onResolveApproval(approval.id, 'rejected')}>Reject</button><button className="primary" onClick={() => onResolveApproval(approval.id, 'approved')}>Approve</button></div></section>)}
      <form className="instruction-composer" onSubmit={submit}>
        <label htmlFor={`instruction-${agent.id}`}>What should this agent do next?</label>
        <textarea
          id={`instruction-${agent.id}`}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder={startsNewSession ? 'Describe the next task...' : 'Add context or ask for the next step...'}
        />
        <div className="composer-footer">
          <small>{startsNewSession ? 'Starting this task creates a new session for this agent.' : 'This continues the current session.'}</small>
          <button className="primary" type="submit" disabled={!draft.trim()}>
            <Send size={15} /> {startsNewSession ? 'Start task' : 'Send'}
          </button>
        </div>
      </form>
    </div>
  );
}

