import { AgentConversation } from '../conversation/AgentConversation';
import type { ModelOption } from '../conversation/Composer';
import { currentTask } from '../runtime/presentation';
import type { AgentNode } from '../types/canvas';

type ActivityTabProps = {
  agent: AgentNode;
  draft: string;
  models: ModelOption[];
  onDraftChange: (value: string) => void;
  onModelChange: (model: string) => void;
  onSubmit: (instruction: string) => void;
  onResolveApproval: (approvalId: string, resolution: 'approved' | 'rejected') => void;
};

export function ActivityTab({ agent, draft, models, onDraftChange, onModelChange, onSubmit, onResolveApproval }: ActivityTabProps) {
  const task = currentTask(agent.data) ?? 'Ready for a new task';
  return (
    <div className="inspector-activity" role="tabpanel" aria-label="Activity">
      <p className="inspector-task" title={task}><span className="sr-only">Current task: </span>{task}</p>
      <AgentConversation agent={agent} draft={draft} models={models} onDraftChange={onDraftChange} onModelChange={onModelChange} onSubmit={onSubmit} onResolveApproval={onResolveApproval} />
    </div>
  );
}
