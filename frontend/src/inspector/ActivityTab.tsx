import { Activity, Send } from 'lucide-react';
import type { FormEvent } from 'react';

import type { AgentNode } from '../types/canvas';
import { presentRuntimeEvent } from '../runtime/presentation';

type ActivityTabProps = {
  agent: AgentNode;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
};

export function ActivityTab({
  agent,
  draft,
  onDraftChange,
  onSubmit,
}: ActivityTabProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim()) onSubmit();
  };

  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Activity">
      <section className="agent-definition">
        <span className="section-eyebrow">Current task</span>
        <p>{agent.data.status === 'Idle' ? 'Ready for a new task.' : agent.data.task}</p>
      </section>
      <section>
        <span className="section-eyebrow">Recent activity</span>
        <ol className="activity-timeline">
          {agent.data.events.map((event, index) => (
            <li key={`${event}-${index}`}>
              <span className="timeline-icon"><Activity size={13} /></span>
              <span>
                <small>Event {index + 1}</small>
                {presentRuntimeEvent(event)}
              </span>
            </li>
          ))}
          {agent.data.events.length === 0 && <li className="empty-state">No activity yet.</li>}
        </ol>
      </section>
      <form className="instruction-composer" onSubmit={submit}>
        <label htmlFor={`instruction-${agent.id}`}>What should this agent do next?</label>
        <textarea
          id={`instruction-${agent.id}`}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder={agent.data.status === 'Idle' ? 'Describe the next task...' : 'Add context or ask for the next step...'}
        />
        <div className="composer-footer">
          <small>{agent.data.status === 'Idle' ? 'Starting this task creates a new session for this agent.' : 'This continues the current session.'}</small>
          <button className="primary" type="submit" disabled={!draft.trim()}>
            <Send size={15} /> {agent.data.status === 'Idle' ? 'Start task' : 'Send'}
          </button>
        </div>
      </form>
    </div>
  );
}

