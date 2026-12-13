import { Archive, Bot, GitBranch, MessageSquare, Plus, Square, Trash2 } from 'lucide-react';

import { AgentConversation } from '../conversation/AgentConversation';
import { AgentState } from '../conversation/AgentState';
import type { ModelOption } from '../conversation/Composer';
import type { AgentInspectorSession, InspectorAction } from '../inspector/state';
import type { AgentNode } from '../types/canvas';
import { currentTask } from '../runtime/presentation';
import { needsNewSession } from '../runtime/session';

type FocusViewProps = {
  agent?: AgentNode;
  highlightedActionId: string | null;
  models: ModelOption[];
  session?: AgentInspectorSession;
  onCreateAgent: () => void;
  onAction: (action: InspectorAction) => void;
  onInstruction: (agentId: string, instruction: string) => void;
  onModelChange: (agentId: string, model: string) => void;
  onCancel: (agentId: string) => void;
  onArchive: (agentId: string) => void;
  onDelete: (agentId: string) => void;
  onResolveApproval: (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => void;
};

export function FocusView({
  agent,
  highlightedActionId,
  models,
  session,
  onCreateAgent,
  onAction,
  onInstruction,
  onModelChange,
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
        <div><button className="primary" onClick={onCreateAgent}><Plus size={16} /> Create agent</button></div>
      </div>
    );
  }

  const startsNewSession = needsNewSession(agent.data);
  const task = currentTask(agent.data) ?? 'Ready for a new task';

  return (
    <div className="focus-view">
      <header className="focus-header">
        <div className="conversation-column">
          <div className="focus-identity">
            <div className="focus-title"><h1>{agent.data.name}</h1><AgentState data={agent.data} /></div>
            <p className="focus-task" title={task}>{task}</p>
            <div className="focus-meta">
              <span><Bot size={14} /> {agent.data.provider}</span>
              <span><GitBranch size={14} /> {agent.data.repository}</span>
            </div>
          </div>
          <div className="focus-actions">
            <button className="danger-ghost" disabled={startsNewSession} onClick={() => onCancel(agent.id)}><Square size={14} /> Cancel</button>
            <button disabled={!startsNewSession} onClick={() => onArchive(agent.id)}><Archive size={14} /> Archive</button>
            <button className="danger-ghost" disabled={!startsNewSession} onClick={() => onDelete(agent.id)}><Trash2 size={14} /> Delete</button>
          </div>
        </div>
      </header>
      <AgentConversation
        agent={agent}
        draft={session.instructionDraft}
        models={models}
        onModelChange={(model) => onModelChange(agent.id, model)}
        highlightedActionId={highlightedActionId}
        onDraftChange={(value) => onAction({ type: 'set-instruction', agentId: agent.id, value })}
        onSubmit={(instruction) => {
          onInstruction(agent.id, instruction);
          onAction({ type: 'clear-instruction', agentId: agent.id });
        }}
        onResolveApproval={(approvalId, resolution) => onResolveApproval(agent.id, approvalId, resolution)}
      />
    </div>
  );
}
