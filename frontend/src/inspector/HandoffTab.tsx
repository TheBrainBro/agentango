import { ArrowRight, Send } from 'lucide-react';

import type { AgentNode } from '../types/canvas';

type HandoffTabProps = {
  agent: AgentNode;
  peers: AgentNode[];
  target: string;
  draft: string;
  onTargetChange: (value: string) => void;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
};

export function HandoffTab({
  agent,
  peers,
  target,
  draft,
  onTargetChange,
  onDraftChange,
  onSubmit,
}: HandoffTabProps) {
  const canSend = Boolean(target && draft.trim());

  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Handoff">
      <div className="handoff-route">
        <span>{agent.data.name}</span>
        <ArrowRight size={16} />
        <span>{peers.find((peer) => peer.id === target)?.data.name ?? 'Select recipient'}</span>
      </div>
      <div className="form-field">
        <label htmlFor={`handoff-target-${agent.id}`}>Recipient</label>
        <select
          id={`handoff-target-${agent.id}`}
          value={target}
          onChange={(event) => onTargetChange(event.target.value)}
        >
          <option value="">Select an agent in {agent.data.projectName ?? agent.data.project}</option>
          {peers.map((peer) => (
            <option key={peer.id} value={peer.id}>
              {peer.data.name} · {peer.data.repository}
            </option>
          ))}
        </select>
      </div>
      <div className="form-field">
        <label htmlFor={`handoff-summary-${agent.id}`}>Handoff summary</label>
        <textarea
          id={`handoff-summary-${agent.id}`}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder="Summarize context, decisions and expected next action"
        />
      </div>
      {peers.length === 0 && (
        <p className="empty-state">No other agents are available in this project.</p>
      )}
      <div className="composer-footer">
        <small>Only agents in the same project can receive this local handoff.</small>
        <button className="primary" disabled={!canSend} onClick={onSubmit}>
          <Send size={15} /> Send handoff
        </button>
      </div>
    </div>
  );
}

