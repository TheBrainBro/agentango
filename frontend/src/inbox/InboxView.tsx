import { ArrowUpRight, CheckCircle2, Inbox } from 'lucide-react';

import type { AgentNode } from '../types/canvas';
import { getInboxItems } from './actions';

type InboxViewProps = {
  agents: AgentNode[];
  project: string;
  onOpenItem: (agentId: string, actionId: string) => void;
  onOpenCanvas: () => void;
  onShowAllProjects: () => void;
};

const kindLabels = { approval: 'Approval', blocker: 'Blocker', decision: 'Decision', review: 'Ready for review' };

export function InboxView({ agents, project, onOpenItem, onOpenCanvas, onShowAllProjects }: InboxViewProps) {
  const items = getInboxItems(agents);
  if (items.length === 0) {
    return (
      <div className="mode-empty">
        <CheckCircle2 size={30} />
        <h1>You're all caught up</h1>
        <p>{project === 'All projects' ? 'No agents need your attention.' : `No agents need attention in ${project}.`}</p>
        <div>
          <button className="primary" onClick={onOpenCanvas}>Open Canvas</button>
          {project !== 'All projects' && <button onClick={onShowAllProjects}>Show all projects</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="inbox-view">
      <header><span><Inbox size={20} /></span><div><h1>Inbox</h1><p>Approvals, blockers, decisions and work ready for review.</p></div><strong>{items.length}</strong></header>
      <div className="inbox-list">
        {items.map((item) => (
          <button key={item.id} className={`inbox-item action-${item.kind}`} onClick={() => onOpenItem(item.agent.id, item.id)}>
            <span className="action-kind">{kindLabels[item.kind]}</span>
            <span className="inbox-copy"><strong>{item.title}</strong><small>{item.summary}</small><i>{item.agent.data.projectName ?? item.agent.data.project} · {item.agent.data.name} · {item.age}</i></span>
            <ArrowUpRight size={17} />
          </button>
        ))}
      </div>
      <p className="simulation-note">Demo items only. Opening an item does not approve, merge or change external systems.</p>
    </div>
  );
}
