import { Activity, Archive, MessageSquare, Plus, Send, Square, Trash2 } from 'lucide-react';
import type { FormEvent } from 'react';

import type { AgentInspectorSession, InspectorAction } from '../inspector/state';
import type { AgentNode } from '../types/canvas';
import { presentRuntimeEvent } from '../runtime/presentation';

type FocusViewProps = {
  agents: AgentNode[];
  agent?: AgentNode;
  highlightedActionId: string | null;
  session?: AgentInspectorSession;
  onSelectAgent: (agentId: string) => void;
  onCreateAgent: () => void;
  onAction: (action: InspectorAction) => void;
  onInstruction: (agentId: string, instruction: string) => void;
  onCancel: (agentId: string) => void;
  onArchive: (agentId: string) => void;
  onDelete: (agentId: string) => void;
  onResolveApproval: (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => void;
};

export function FocusView({
  agents,
  agent,
  highlightedActionId,
  session,
  onSelectAgent,
  onCreateAgent,
  onAction,
  onInstruction,
  onCancel,
  onArchive,
  onDelete,
  onResolveApproval,
}: FocusViewProps) {
  if (!agent || !session) {
    return (
      <div className="mode-empty">
        <MessageSquare size={28} />
        <h1>No agents in this project</h1>
        <p>Create an agent or select another project to start focused work.</p>
        <button className="primary" onClick={onCreateAgent}><Plus size={16} /> Create agent</button>
      </div>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const instruction = session.instructionDraft.trim();
    if (!instruction) return;
    onInstruction(agent.id, instruction);
    onAction({ type: 'clear-instruction', agentId: agent.id });
  };
  const highlightedAction = agent.data.actions?.find((action) => action.id === highlightedActionId);

  return (
    <div className="focus-view">
      <header className="focus-header">
        <div>
          <span className="section-eyebrow">Focused agent</span>
          <h1>{agent.data.name}</h1>
          <p>{agent.data.projectName ?? agent.data.project} · {agent.data.status}</p>
        </div>
        <div className="focus-actions">
          <button className="danger" disabled={!agent.data.sessionId || agent.data.status === 'Idle'} onClick={() => onCancel(agent.id)}><Square size={14} /> Cancel</button>
          <label htmlFor="focus-agent">Agent</label>
          <select id="focus-agent" value={agent.id} onChange={(event) => onSelectAgent(event.target.value)}>
            {agents.map((option) => <option key={option.id} value={option.id}>{option.data.name}</option>)}
          </select>
          <button disabled={agent.data.status !== 'Idle'} onClick={() => onArchive(agent.id)}><Archive size={14} /> Archive</button>
          <button className="danger-ghost" disabled={agent.data.status !== 'Idle'} onClick={() => onDelete(agent.id)}><Trash2 size={14} /> Delete</button>
        </div>
      </header>
      <section className="focus-task">
        <span className="section-eyebrow">Current task</span>
        <strong>{agent.data.status === 'Idle' ? 'Ready for a new task' : agent.data.task}</strong>
        <small>An agent can complete many tasks over time. Each new task starts a separate session.</small>
      </section>
      <section className="focus-details" aria-label="Agent details">
        <div><span className="section-eyebrow">Provider</span><strong>{agent.data.provider}</strong></div>
        <div><span className="section-eyebrow">Codebase</span><strong>{agent.data.repository}</strong></div>
        <div><span className="section-eyebrow">Environments</span><small>No environment workflow is configured.</small></div>
      </section>
      {highlightedAction && (
        <section className={`focus-context action-${highlightedAction.kind}`} aria-label="Selected inbox item">
          <strong>{highlightedAction.title}</strong>
          <span>{highlightedAction.summary}</span>
          {highlightedAction.kind === 'approval' && highlightedAction.resolvable && (
            <div className="focus-context-actions">
              <button onClick={() => onResolveApproval(agent.id, highlightedAction.id, 'rejected')}>Reject</button>
              <button className="primary" onClick={() => onResolveApproval(agent.id, highlightedAction.id, 'approved')}>Approve</button>
            </div>
          )}
        </section>
      )}
      <div className="focus-grid">
        <section className="focus-panel conversation-panel">
          <header><MessageSquare size={17} /><strong>Conversation and activity</strong></header>
          <ol className="focus-timeline">
            {agent.data.events.map((event, index) => (
              <li key={`${event}-${index}`}><Activity size={14} /><span><small>Event {index + 1}</small>{presentRuntimeEvent(event)}</span></li>
            ))}
            {agent.data.events.length === 0 && <li className="empty-state">No activity yet.</li>}
          </ol>
          <form className="focus-composer" onSubmit={submit}>
            <label htmlFor={`focus-instruction-${agent.id}`}>What should this agent do next?</label>
            <textarea
              id={`focus-instruction-${agent.id}`}
              value={session.instructionDraft}
              onChange={(event) => onAction({ type: 'set-instruction', agentId: agent.id, value: event.target.value })}
              placeholder={agent.data.status === 'Idle' ? 'Describe the next task...' : 'Add context or ask for the next step...'}
            />
            <div className="composer-footer">
              <small>{agent.data.status === 'Idle' ? 'Starting this task creates a new session.' : 'This continues the current session.'}</small>
              <button className="primary" type="submit" disabled={!session.instructionDraft.trim()}><Send size={15} /> {agent.data.status === 'Idle' ? 'Start task' : 'Send'}</button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
