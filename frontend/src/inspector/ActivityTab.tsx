import { AgentConversation } from '../conversation/AgentConversation';
import type { AnswerDraft } from '../conversation/answers';
import type { ModelOption } from '../conversation/Composer';
import type { QuestionReply } from '../conversation/PendingQuestion';
import { currentTask } from '../runtime/presentation';
import type { AgentNode } from '../types/canvas';

type ActivityTabProps = {
  agent: AgentNode;
  draft: string;
  answerDrafts: Record<string, AnswerDraft[]>;
  models: ModelOption[];
  onDraftChange: (value: string) => void;
  onModelChange: (model: string) => void;
  onSubmit: (instruction: string) => void;
  onResolveApproval: (approvalId: string, resolution: 'approved' | 'rejected') => void;
  onAnswersChange: (questionId: string, drafts: AnswerDraft[]) => void;
  onResolveQuestion: (questionId: string, reply: QuestionReply) => Promise<boolean>;
};

export function ActivityTab({ agent, draft, answerDrafts, models, onDraftChange, onModelChange, onSubmit, onResolveApproval, onAnswersChange, onResolveQuestion }: ActivityTabProps) {
  const task = currentTask(agent.data) ?? 'Ready for a new task';
  return (
    <div className="inspector-activity" role="tabpanel" aria-label="Activity">
      <p className="inspector-task" title={task}><span className="sr-only">Current task: </span>{task}</p>
      <AgentConversation agent={agent} draft={draft} answerDrafts={answerDrafts} models={models} onDraftChange={onDraftChange} onModelChange={onModelChange} onSubmit={onSubmit} onResolveApproval={onResolveApproval} onAnswersChange={onAnswersChange} onResolveQuestion={onResolveQuestion} />
    </div>
  );
}
