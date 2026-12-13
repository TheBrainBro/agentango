import { AgentConversation } from '../conversation/AgentConversation';
import type { AgentNode } from '../types/canvas';

type ActivityTabProps = {
  agent: AgentNode;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: (instruction: string) => void;
  onResolveApproval: (approvalId: string, resolution: 'approved' | 'rejected') => void;
};

export function ActivityTab({ agent, draft, onDraftChange, onSubmit, onResolveApproval }: ActivityTabProps) {
  const task = agent.data.status === 'Idle' ? 'Ready for a new task' : agent.data.task;
  return (
    <div className="inspector-activity" role="tabpanel" aria-label="Activity">
      <p className="inspector-task" title={task}><span className="sr-only">Current task: </span>{task}</p>
      <AgentConversation agent={agent} draft={draft} onDraftChange={onDraftChange} onSubmit={onSubmit} onResolveApproval={onResolveApproval} />
    </div>
  );
}
