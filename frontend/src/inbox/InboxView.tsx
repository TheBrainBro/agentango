import { ArrowLeftRight, ArrowUpRight, CheckCircle2, CircleAlert, CircleHelp, Eye, Inbox, OctagonX, ShieldCheck, Split } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import type { Promotion } from '../api/contracts';
import type { ActionKind, AgentNode } from '../types/canvas';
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

const kinds: Record<ActionKind, { label: string; icon: LucideIcon }> = {
  error: { label: 'Error', icon: CircleAlert },
  approval: { label: 'Approval', icon: ShieldCheck },
  question: { label: 'Question', icon: CircleHelp },
  blocker: { label: 'Blocker', icon: OctagonX },
  decision: { label: 'Decision', icon: Split },
  handoff: { label: 'Between agents', icon: ArrowLeftRight },
  review: { label: 'Ready for review', icon: Eye },
};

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
        {items.map((item) => {
          const { label, icon: KindIcon } = kinds[item.kind];
          return (
            <button key={item.id} className={`inbox-item action-${item.kind}`} onClick={() => onOpenItem(item.agent.id, item.id)}>
              <span className="action-icon" aria-hidden="true"><KindIcon size={16} /></span>
              <span className="inbox-copy"><strong>{item.title}</strong>{item.tool?.detail
                ? <>{item.tool.description && <small>{item.tool.description}</small>}<code>{item.tool.detail}</code></>
                : <small>{item.summary}</small>}<i><b className="action-kind">{label}</b>{[item.agent.data.projectName ?? item.agent.data.project, item.agent.data.name, item.age].filter(Boolean).map((part) => ` · ${part}`).join('')}</i></span>
              <ArrowUpRight size={17} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
