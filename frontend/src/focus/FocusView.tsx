import { Archive, Bot, FolderGit2, History, MessageSquare, Plus, Square, SquarePen, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { AgentName } from '../agents/AgentName';
import { AgentConversation, type CommandsApi, type QueuedMessageAction } from '../conversation/AgentConversation';
import { AgentState } from '../conversation/AgentState';
import { ContextUsage } from '../conversation/ContextUsage';
import type { ModelOption } from '../api/contracts';
import type { AgentPreferences } from '../preferences/preferences';
import type { QuestionReply } from '../conversation/PendingQuestion';
import { ConversationHistory, type HistoryApi } from '../history/ConversationHistory';
import type { AgentInspectorSession, InspectorAction } from '../inspector/state';
import type { AgentNode, TimelineEntry } from '../types/canvas';
import { currentTask } from '../runtime/presentation';
import { isBusy, needsNewSession } from '../runtime/session';
import { WorkspaceInfo } from '../workspace/WorkspaceInfo';

type FocusViewProps = {
  api: HistoryApi & CommandsApi;
  agent?: AgentNode;
  highlightedActionId: string | null;
  models: ModelOption[];
  session?: AgentInspectorSession;
  onCreateAgent: () => void;
  onAction: (action: InspectorAction) => void;
  onInstruction: (agentId: string, instruction: string, attachments?: File[]) => void;
  onPreferencesChange: (agentId: string, preferences: AgentPreferences) => void;
  onRename: (agentId: string, name: string) => Promise<void>;
  onStop: (agentId: string) => void;
  onNewConversation: (agentId: string) => void;
  onContinueConversation: (agentId: string, sessionId: string) => Promise<void>;
  onArchive: (agentId: string) => void;
  onDelete: (agentId: string) => void;
  onRestoreWorkspace: (agentId: string) => void;
  onResolveApproval: (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => void;
  onResolveQuestion: (agentId: string, questionId: string, reply: QuestionReply) => Promise<boolean>;
  onQueuedMessage: (agentId: string, entry: TimelineEntry, action: QueuedMessageAction) => void;
};

export function FocusView({
  api,
  agent,
  highlightedActionId,
  models,
  session,
  onCreateAgent,
  onAction,
  onInstruction,
  onPreferencesChange,
  onRename,
  onStop,
  onNewConversation,
  onContinueConversation,
  onArchive,
  onDelete,
  onRestoreWorkspace,
  onResolveApproval,
  onResolveQuestion,
  onQueuedMessage,
}: FocusViewProps) {
  // Of one agent, so another one opens with its conversation.
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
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
  const showsHistory = historyOf === agent.id;
  const task = currentTask(agent.data) ?? 'Ready for a new task';

  return (
    <div className="focus-view">
      <header className="focus-header">
        <div className="conversation-column">
          <div className="focus-identity">
            <div className="focus-title"><AgentName as="h1" id="focus-agent-name" name={agent.data.name} editing={renaming === agent.id} onEditingChange={(editing) => setRenaming(editing ? agent.id : null)} onRename={(name) => onRename(agent.id, name)} /><AgentState data={agent.data} /></div>
            <p className="focus-task" title={task}>{task}</p>
            <div className="focus-meta">
              <span><Bot size={14} /> {agent.data.provider}</span>
              <span><FolderGit2 size={14} /> {agent.data.repository}</span>
              <ContextUsage data={agent.data} />
            </div>
            <WorkspaceInfo workspace={agent.data.workspace} onRestore={() => onRestoreWorkspace(agent.id)} />
          </div>
          <div className="focus-actions">
            {busy && <button className="danger-ghost" title="Stop the agent and keep the conversation" disabled={agent.data.sessionStatus === 'cancelling'} onClick={() => onStop(agent.id)}><Square size={14} /> Stop</button>}
            {!busy && !needsNewSession(agent.data) && <button title="Close this conversation and start without its context" onClick={() => { setHistoryOf(null); onNewConversation(agent.id); }}><SquarePen size={14} /> New conversation</button>}
            <button aria-pressed={showsHistory} title="Previous conversations of this agent" onClick={() => setHistoryOf(showsHistory ? null : agent.id)}><History size={14} /> History</button>
            <button disabled={busy} title={busy ? 'Stop the agent first' : undefined} onClick={() => onArchive(agent.id)}><Archive size={14} /> Archive</button>
            <button className="danger-ghost" disabled={busy} title={busy ? 'Stop the agent first' : undefined} onClick={() => onDelete(agent.id)}><Trash2 size={14} /> Delete</button>
          </div>
        </div>
      </header>
      {showsHistory ? <ConversationHistory key={agent.id} agent={agent} api={api} onContinue={(sessionId) => onContinueConversation(agent.id, sessionId)} onClose={() => setHistoryOf(null)} /> : <AgentConversation
        api={api}
        agent={agent}
        draft={session.instructionDraft}
        attachments={session.attachmentDraft}
        answerDrafts={session.answerDrafts}
        models={models}
        onPreferencesChange={(preferences) => onPreferencesChange(agent.id, preferences)}
        highlightedActionId={highlightedActionId}
        onDraftChange={(value) => onAction({ type: 'set-instruction', agentId: agent.id, value })}
        onAttachmentsChange={(attachments) => onAction({ type: 'set-attachments', agentId: agent.id, attachments })}
        onSubmit={(instruction, attachments) => {
          onInstruction(agent.id, instruction, attachments);
          onAction({ type: 'clear-instruction', agentId: agent.id });
        }}
        onResolveApproval={(approvalId, resolution) => onResolveApproval(agent.id, approvalId, resolution)}
        onAnswersChange={(questionId, drafts) => onAction({ type: 'set-answers', agentId: agent.id, questionId, drafts })}
        onResolveQuestion={(questionId, reply) => onResolveQuestion(agent.id, questionId, reply)}
onQueuedMessage={(entry, action) => onQueuedMessage(agent.id, entry, action)}
      />}
    </div>
  );
}
