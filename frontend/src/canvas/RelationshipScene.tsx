import { CircleCheck, FileText, MessageCircle, MessageSquareText, PackageOpen, type LucideIcon } from 'lucide-react';

import { AgentFace } from '../agents/AgentFace';
import type { AgentNode, AgentStatus, RelationshipKind } from '../types/canvas';

type Moods = { before: AgentStatus; after: AgentStatus };

/** What travels between the agents, and how each one is before and after it arrives. */
const scenes: Record<RelationshipKind, { icon: LucideIcon; reply?: LucideIcon; source: Moods; target: Moods }> = {
  message: { icon: MessageCircle, source: { before: 'Working', after: 'Working' }, target: { before: 'Working', after: 'Working' } },
  dependency: { icon: CircleCheck, source: { before: 'Working', after: 'Idle' }, target: { before: 'Idle', after: 'Working' } },
  handoff: { icon: PackageOpen, source: { before: 'Working', after: 'Idle' }, target: { before: 'Idle', after: 'Working' } },
  review: { icon: FileText, reply: MessageSquareText, source: { before: 'Working', after: 'Working' }, target: { before: 'Idle', after: 'Working' } },
};

function Actor({ agent, moods }: { agent: AgentNode; moods: Moods }) {
  return (
    <div className="scene-actor">
      <span>
        <AgentFace seed={agent.id} status={moods.before} className="is-before" />
        <AgentFace seed={agent.id} status={moods.after} className="is-after" />
      </span>
      <strong>{agent.data.name}</strong>
    </div>
  );
}

/** A short loop that shows what a relationship is for. The sentence next to it says the same. */
export function RelationshipScene({ kind, source, target }: { kind: RelationshipKind; source: AgentNode; target: AgentNode }) {
  const { icon: Icon, reply: Reply, ...moods } = scenes[kind];
  return (
    // Starts again when the type changes, so its parts move together.
    <div key={kind} className={`relationship-scene kind-${kind}`} aria-hidden="true">
      <Actor agent={source} moods={moods.source} />
      <div className="scene-path">
        <div className="scene-track"><span className="scene-item"><Icon size={16} />{Reply && <Reply size={16} />}</span></div>
      </div>
      <Actor agent={target} moods={moods.target} />
    </div>
  );
}
