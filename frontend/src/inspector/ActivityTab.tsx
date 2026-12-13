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
  return (
    <div className="inspector-activity" role="tabpanel" aria-label="Activity">
      <AgentConversation agent={agent} draft={draft} onDraftChange={onDraftChange} onSubmit={onSubmit} onResolveApproval={onResolveApproval}>
        <section className="agent-definition">
          <span className="section-eyebrow">Current task</span>
          <p>{agent.data.status === 'Idle' ? 'Ready for a new task.' : agent.data.task}</p>
        </section>
      </AgentConversation>
    </div>
  );
}
