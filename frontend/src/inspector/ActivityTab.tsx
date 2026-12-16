import { AgentConversation, type CommandsApi, type QueuedMessageAction } from '../conversation/AgentConversation';
import type { AnswerDraft } from '../conversation/answers';
import type { ModelOption } from '../api/contracts';
import type { AgentPreferences } from '../preferences/preferences';
import type { QuestionReply } from '../conversation/PendingQuestion';
import { currentTask } from '../runtime/presentation';
import type { AgentNode, TimelineEntry } from '../types/canvas';
import { WorkspaceInfo } from '../workspace/WorkspaceInfo';

type ActivityTabProps = {
  api: CommandsApi;
  agent: AgentNode;
  draft: string;
  attachments: File[];
  answerDrafts: Record<string, AnswerDraft[]>;
  models: ModelOption[];
  onRestoreWorkspace: () => void;
  onDraftChange: (value: string) => void;
  onAttachmentsChange: (attachments: File[]) => void;
  onPreferencesChange: (preferences: AgentPreferences) => void;
  onSubmit: (instruction: string, attachments?: File[]) => void;
  onResolveApproval: (approvalId: string, resolution: 'approved' | 'rejected') => void;
  onAnswersChange: (questionId: string, drafts: AnswerDraft[]) => void;
  onResolveQuestion: (questionId: string, reply: QuestionReply) => Promise<boolean>;
  onQueuedMessage: (entry: TimelineEntry, action: QueuedMessageAction) => void;
};

export function ActivityTab({ api, agent, draft, attachments, answerDrafts, models, onRestoreWorkspace, onDraftChange, onAttachmentsChange, onPreferencesChange, onSubmit, onResolveApproval, onAnswersChange, onResolveQuestion, onQueuedMessage }: ActivityTabProps) {
  const task = currentTask(agent.data) ?? 'Ready for a new task';
  return (
    <div className="inspector-activity" role="tabpanel" aria-label="Activity">
      <p className="inspector-task" title={task}><span className="sr-only">Current task: </span>{task}</p>
      <WorkspaceInfo workspace={agent.data.workspace} onRestore={onRestoreWorkspace} />
      <AgentConversation api={api} agent={agent} draft={draft} attachments={attachments} answerDrafts={answerDrafts} models={models} onDraftChange={onDraftChange} onAttachmentsChange={onAttachmentsChange} onPreferencesChange={onPreferencesChange} onSubmit={onSubmit} onResolveApproval={onResolveApproval} onAnswersChange={onAnswersChange} onResolveQuestion={onResolveQuestion} onQueuedMessage={onQueuedMessage} />
    </div>
  );
}
