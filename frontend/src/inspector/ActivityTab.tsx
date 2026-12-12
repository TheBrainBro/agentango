import { Activity, Send } from 'lucide-react';
import type { FormEvent } from 'react';

import type { AgentNode } from '../types/canvas';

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
        <span className="section-eyebrow">Agent definition</span>
        <span className={`data-origin origin-${agent.data.origin}`}>{agent.data.origin === 'simulated' ? 'Simulated runtime' : agent.data.origin === 'live' ? 'Live runtime' : 'Runtime unavailable'}</span>
        <p>{agent.data.definition || 'No definition yet.'}</p>
      </section>
      <section>
        <span className="section-eyebrow">Activity timeline</span>
        <ol className="activity-timeline">
          {agent.data.events.map((event, index) => (
            <li key={`${event}-${index}`}>
              <span className="timeline-icon"><Activity size={13} /></span>
              <span>
                <small>Event {index + 1}</small>
                {event}
              </span>
            </li>
          ))}
        </ol>
      </section>
      <form className="instruction-composer" onSubmit={submit}>
        <label htmlFor={`instruction-${agent.id}`}>Instruction</label>
        <textarea
          id={`instruction-${agent.id}`}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder="Send an instruction..."
        />
        <div className="composer-footer">
          <small>Persistent Simulator session. External providers are not connected yet.</small>
          <button className="primary" type="submit" disabled={!draft.trim()}>
            <Send size={15} /> Send
          </button>
        </div>
      </form>
    </div>
  );
}

