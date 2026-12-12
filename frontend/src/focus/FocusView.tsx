import { Activity, Archive, Bot, GitBranch, MessageSquare, Plus, Send, Square, Trash2 } from 'lucide-react';
import { useEffect, type FormEvent } from 'react';

import type { AgentInspectorSession, InspectorAction } from '../inspector/state';
import type { AgentNode } from '../types/canvas';
import { presentRuntimeEvent } from '../runtime/presentation';
import { needsNewSession } from '../runtime/session';

type FocusViewProps = {
  agent?: AgentNode;
  highlightedActionId: string | null;
  session?: AgentInspectorSession;
  onCreateAgent: () => void;
  onAction: (action: InspectorAction) => void;
  onInstruction: (agentId: string, instruction: string) => void;
  onCancel: (agentId: string) => void;
  onArchive: (agentId: string) => void;
  onDelete: (agentId: string) => void;
  onResolveApproval: (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => void;
};

export function FocusView({
  agent,
  highlightedActionId,
  session,
  onCreateAgent,
  onAction,
  onInstruction,
  onCancel,
  onArchive,
  onDelete,
  onResolveApproval,
}: FocusViewProps) {
  useEffect(() => {
    if (!highlightedActionId) return;
    const target = document.getElementById(`approval-${highlightedActionId}`);
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [highlightedActionId]);
  if (!agent || !session) {
    return (
      <div className="mode-empty">
        <MessageSquare size={28} />
        <h1>No agents in this project</h1>
        <p>Create an agent or select another project to start focused work.</p>
        <div><button className="primary" onClick={onCreateAgent}><Plus size={16} /> Create agent</button></div>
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
  const startsNewSession = needsNewSession(agent.data);
  const pendingApprovals = agent.data.actions?.filter((action) => action.kind === 'approval' && action.resolvable) ?? [];
  const visibleEvents = agent.data.events.flatMap((event, index) => {
    const presentation = presentRuntimeEvent(event);
    return presentation ? [{ key: `${event}-${index}`, presentation }] : [];
  });

  return (
    <div className="focus-view">
      <header className="focus-header">
        <div>
          <span className="section-eyebrow">Focused agent</span>
          <h1>{agent.data.name}</h1>
          <p className={`focus-status status-${agent.data.status.toLowerCase().replaceAll(' ', '-')}`}>{agent.data.status}</p>
        </div>
        <div className="focus-actions">
          <span className="focus-meta"><Bot size={15} /> {agent.data.provider}{agent.data.model ? ` · ${agent.data.model}` : ''}</span>
          <span className="focus-meta"><GitBranch size={15} /> {agent.data.repository}</span>
          <button className="danger" disabled={startsNewSession} onClick={() => onCancel(agent.id)}><Square size={14} /> Cancel</button>
          <button disabled={!startsNewSession} onClick={() => onArchive(agent.id)}><Archive size={14} /> Archive</button>
          <button className="danger-ghost" disabled={!startsNewSession} onClick={() => onDelete(agent.id)}><Trash2 size={14} /> Delete</button>
        </div>
      </header>
      <section className="focus-task">
        <span className="section-eyebrow">Current task</span>
        <strong>{agent.data.status === 'Idle' ? 'Ready for a new task' : agent.data.task}</strong>
        <small>An agent can complete many tasks over time. Each new task starts a separate session.</small>
      </section>
      <div className="focus-grid">
        <section className="focus-panel conversation-panel">
          <header><MessageSquare size={17} /><strong>Conversation and activity</strong></header>
          <ol className="focus-timeline">
            {visibleEvents.map(({ key, presentation }) => (
              <li className="timeline-entry" key={key}><Activity size={14} /><span><small>{presentation.label}</small>{presentation.content}</span></li>
            ))}
            {visibleEvents.length === 0 && <li className="empty-state">No activity yet.</li>}
          </ol>
          {pendingApprovals.map((approval) => (
            <section id={`approval-${approval.id}`} key={approval.id} className={`focus-context action-approval ${highlightedActionId === approval.id ? 'highlighted' : ''}`} aria-label="Approval required">
              <strong>{approval.title}</strong><span>{approval.summary}</span>
              <div className="focus-context-actions"><button onClick={() => onResolveApproval(agent.id, approval.id, 'rejected')}>Reject</button><button className="primary" onClick={() => onResolveApproval(agent.id, approval.id, 'approved')}>Approve</button></div>
            </section>
          ))}
          <form className="focus-composer" onSubmit={submit}>
            <label htmlFor={`focus-instruction-${agent.id}`}>What should this agent do next?</label>
            <textarea
              id={`focus-instruction-${agent.id}`}
              value={session.instructionDraft}
              onChange={(event) => onAction({ type: 'set-instruction', agentId: agent.id, value: event.target.value })}
              placeholder={startsNewSession ? 'Describe the next task...' : 'Add context or ask for the next step...'}
            />
            <div className="composer-footer">
              <small>{startsNewSession ? 'Starting this task creates a new session.' : 'This continues the current session.'}</small>
              <button className="primary" type="submit" disabled={!session.instructionDraft.trim()}><Send size={15} /> {startsNewSession ? 'Start task' : 'Send'}</button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
