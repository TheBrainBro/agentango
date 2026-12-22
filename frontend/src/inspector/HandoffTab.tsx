import { PackageOpen } from 'lucide-react';

import { TaskConversationToggle, WaitForAllToggle } from '../agents/TaskConversationToggle';
import type { TaskSettings } from '../api/contracts';
import { CoordinationCard, type AgentSummary } from '../coordination/CoordinationCard';
import { itemsOf, receivesTasks } from '../coordination/items';
import { gathersWork } from '../coordination/waiting';
import type { CoordinationItem, ItemAction, Relationship } from '../types/coordination';

export type CoordinationProps = {
  items: CoordinationItem[];
  relationships: Relationship[];
  agents: ReadonlyMap<string, AgentSummary>;
  onItemAction: (itemId: string, action: ItemAction) => void;
};

/** What an agent sent and received. */
type HandoffTabProps = CoordinationProps & {
  agentId: string;
  newConversationPerTask: boolean;
  waitForAll: boolean;
  onTaskSettingChange: (setting: keyof TaskSettings, value: boolean) => void;
};

export function HandoffTab({ agentId, newConversationPerTask, waitForAll, onTaskSettingChange, items, relationships, agents, onItemAction }: HandoffTabProps) {
  const own = itemsOf(items, agentId);
  // Only useful to an agent that receives tasks, and still shown while it is on, to turn it off.
  const showsTasks = newConversationPerTask || receivesTasks(agentId, relationships, items);
  const showsWaiting = waitForAll || gathersWork(agentId, relationships);
  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Handoff">
      {(showsTasks || showsWaiting) && (
        <section>
          <span className="section-eyebrow">Tasks</span>
          {showsTasks && <TaskConversationToggle checked={newConversationPerTask} onChange={(value) => onTaskSettingChange('newConversationPerTask', value)} />}
          {showsWaiting && <WaitForAllToggle checked={waitForAll} onChange={(value) => onTaskSettingChange('waitForAll', value)} />}
        </section>
      )}
      {own.map((item) => <CoordinationCard key={item.id} item={item} agents={agents} onAction={onItemAction} />)}
      {own.length === 0 && (
        <section className="environment-empty">
          <span className="environment-empty-icon"><PackageOpen size={20} /></span>
          <h2>Nothing sent or received</h2>
          <p>Connect two agents on the canvas to send work from one to the other. They can also ask for it themselves, and you decide.</p>
        </section>
      )}
    </div>
  );
}
