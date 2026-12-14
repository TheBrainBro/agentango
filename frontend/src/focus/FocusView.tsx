import { Archive, Bot, FolderGit2, MessageSquare, Plus, Square, SquarePen, Trash2 } from 'lucide-react';

import { AgentConversation } from '../conversation/AgentConversation';
import { AgentState } from '../conversation/AgentState';
import type { ModelOption } from '../api/contracts';
import type { AgentPreferences } from '../preferences/preferences';
import type { QuestionReply } from '../conversation/PendingQuestion';
import type { AgentInspectorSession, InspectorAction } from '../inspector/state';
import type { AgentNode } from '../types/canvas';
import { currentTask } from '../runtime/presentation';
import { canStop, isBusy, needsNewSession } from '../runtime/session';
import { WorkspaceInfo } from '../workspace/WorkspaceInfo';

type FocusViewProps = {
  agent?: AgentNode;
  highlightedActionId: string | null;
  models: ModelOption[];
  session?: AgentInspectorSession;
  onCreateAgent: () => void;
  onAction: (action: InspectorAction) => void;
  onInstruction: (agentId: string, instruction: string) => void;
  onPreferencesChange: (agentId: string, preferences: AgentPreferences) => void;
  onStop: (agentId: string) => void;
  onNewConversation: (agentId: string) => void;
  onArchive: (agentId: string) => void;
  onDelete: (agentId: string) => void;
  onRestoreWorkspace: (agentId: string) => void;
  onResolveApproval: (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => void;
  onResolveQuestion: (agentId: string, questionId: string, reply: QuestionReply) => Promise<boolean>;
};

export function FocusView({
  agent,
  highlightedActionId,
  models,
  session,
  onCreateAgent,
  onAction,
  onInstruction,
  onPreferencesChange,
  onStop,
  onNewConversation,
  onArchive,
  onDelete,
  onRestoreWorkspace,
  onResolveApproval,
  onResolveQuestion,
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

  const busy = isBusy(agent.data);
  const stoppable = canStop(agent.data);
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
              <span><FolderGit2 size={14} /> {agent.data.repository}</span>
            </div>
            <WorkspaceInfo workspace={agent.data.workspace} onRestore={() => onRestoreWorkspace(agent.id)} />
          </div>
          <div className="focus-actions">
            {stoppable && <button className="danger-ghost" title="Stop the agent and keep the conversation" disabled={agent.data.sessionStatus === 'cancelling'} onClick={() => onStop(agent.id)}><Square size={14} /> Stop</button>}
            {!stoppable && !needsNewSession(agent.data) && <button title="Close this conversation and start without its context" onClick={() => onNewConversation(agent.id)}><SquarePen size={14} /> New conversation</button>}
            <button disabled={busy} title={busy ? 'Stop the agent first' : undefined} onClick={() => onArchive(agent.id)}><Archive size={14} /> Archive</button>
            <button className="danger-ghost" disabled={busy} title={busy ? 'Stop the agent first' : undefined} onClick={() => onDelete(agent.id)}><Trash2 size={14} /> Delete</button>
          </div>
        </div>
      </header>
      <AgentConversation
        agent={agent}
        draft={session.instructionDraft}
        answerDrafts={session.answerDrafts}
        models={models}
        onPreferencesChange={(preferences) => onPreferencesChange(agent.id, preferences)}
        highlightedActionId={highlightedActionId}
        onDraftChange={(value) => onAction({ type: 'set-instruction', agentId: agent.id, value })}
        onSubmit={(instruction) => {
          onInstruction(agent.id, instruction);
          onAction({ type: 'clear-instruction', agentId: agent.id });
        }}
        onResolveApproval={(approvalId, resolution) => onResolveApproval(agent.id, approvalId, resolution)}
        onAnswersChange={(questionId, drafts) => onAction({ type: 'set-answers', agentId: agent.id, questionId, drafts })}
        onResolveQuestion={(questionId, reply) => onResolveQuestion(agent.id, questionId, reply)}
      />
    </div>
  );
}
