import { ArrowUpRight, CheckCircle2, Inbox } from 'lucide-react';

import type { Promotion } from '../api/contracts';
import type { AgentNode } from '../types/canvas';
import type { CoordinationItem } from '../types/coordination';
import { getInboxItems } from './actions';

type InboxViewProps = {
  agents: AgentNode[];
  coordination: CoordinationItem[];
  promotions: Promotion[];
  projectName: string | null;
  onOpenItem: (agentId: string, actionId: string) => void;
  onOpenCanvas: () => void;
  onShowAllProjects: () => void;
};

const kindLabels = { error: 'Error', approval: 'Approval', question: 'Question', blocker: 'Blocker', decision: 'Decision', handoff: 'Between agents', review: 'Ready for review' };

export function InboxView({ agents, coordination, promotions, projectName, onOpenItem, onOpenCanvas, onShowAllProjects }: InboxViewProps) {
  const items = getInboxItems(agents, coordination, promotions);
  if (items.length === 0) {
    return (
      <div className="mode-empty">
        <CheckCircle2 size={30} />
        <h1>You're all caught up</h1>
        <p>{projectName ? `No agents need attention in ${projectName}.` : 'No agents need your attention.'}</p>
        <div>
          <button className="primary" onClick={onOpenCanvas}>Open Canvas</button>
          {projectName && <button onClick={onShowAllProjects}>Show all projects</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="inbox-view">
      <header><span><Inbox size={20} /></span><div><h1>Inbox</h1><p>Errors, approvals, promotions, questions, blockers, handoffs and work ready for review.</p></div><strong>{items.length}</strong></header>
      <div className="inbox-list">
        {items.map((item) => (
          <button key={item.id} className={`inbox-item action-${item.kind}`} onClick={() => onOpenItem(item.agent.id, item.id)}>
            <span className="action-kind">{kindLabels[item.kind]}</span>
            <span className="inbox-copy"><strong>{item.title}</strong>{item.tool?.detail
              ? <>{item.tool.description && <small>{item.tool.description}</small>}<code>{item.tool.detail}</code></>
              : <small>{item.summary}</small>}<i>{[item.agent.data.projectName ?? item.agent.data.project, item.agent.data.name, item.age].filter(Boolean).join(' · ')}</i></span>
            <ArrowUpRight size={17} />
          </button>
        ))}
      </div>
    </div>
  );
}
