import { Maximize2, PanelRight, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import type { AgentNode } from '../types/canvas';
import { ActivityTab } from './ActivityTab';
import { EnvironmentsTab } from './EnvironmentsTab';
import { HandoffTab } from './HandoffTab';
import {
  inspectorTabs,
  type AgentInspectorSession,
  type InspectorAction,
} from './state';

type AgentInspectorProps = {
  agent: AgentNode;
  peers: AgentNode[];
  docked: boolean;
  session: AgentInspectorSession;
  onAction: (action: InspectorAction) => void;
  onClose: () => void;
  onInstruction: (agentId: string, instruction: string) => void;
  onHandoff: (sourceId: string, targetId: string, summary: string) => void;
};

type AgentScopedAction =
  | { type: 'set-tab'; tab: AgentInspectorSession['activeTab'] }
  | { type: 'set-instruction'; value: string }
  | { type: 'set-handoff-target'; value: string }
  | { type: 'set-handoff-draft'; value: string }
  | { type: 'clear-instruction' }
  | { type: 'clear-handoff' };

export function AgentInspector({
  agent,
  peers,
  docked,
  session,
  onAction,
  onClose,
  onInstruction,
  onHandoff,
}: AgentInspectorProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEscape);

    return () => {
      window.removeEventListener('keydown', handleEscape);
      previousFocusRef.current?.focus();
    };
  }, [agent.id, onClose]);

  const dispatchForAgent = (action: AgentScopedAction) => {
    onAction({ ...action, agentId: agent.id });
  };

  return (
    <section
      className={`inspector ${docked ? 'docked' : 'floating'}`}
      role={docked ? 'complementary' : 'dialog'}
      aria-modal={docked ? undefined : true}
      aria-labelledby="agent-inspector-title"
    >
      <header className="inspector-header">
        <div className={`mark small ${agent.data.provider.toLowerCase()}`}>
          {agent.data.provider === 'Claude' ? 'CL' : 'CX'}
        </div>
        <div className="grow">
          <strong id="agent-inspector-title">{agent.data.name}</strong>
          <small>
            {agent.data.provider} · {agent.data.project} · {agent.data.repository}
          </small>
        </div>
        <span className={`inspector-status status-${agent.data.status.toLowerCase().replaceAll(' ', '-')}`}>
          {agent.data.status}
        </span>
        <button
          type="button"
          aria-label={docked ? 'Float inspector' : 'Dock inspector'}
          title={docked ? 'Float inspector' : 'Dock inspector'}
          onClick={() => onAction({ type: 'set-docked', docked: !docked })}
        >
          {docked ? <Maximize2 size={18} /> : <PanelRight size={18} />}
        </button>
        <button ref={closeButtonRef} type="button" aria-label="Close inspector" onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <nav className="tabs" role="tablist" aria-label="Agent inspector sections">
        {inspectorTabs.map((tab) => (
          <button
            type="button"
            role="tab"
            aria-selected={session.activeTab === tab}
            key={tab}
            className={session.activeTab === tab ? 'active' : ''}
            onClick={() => dispatchForAgent({ type: 'set-tab', tab })}
          >
            {tab}
          </button>
        ))}
      </nav>
      <div className="inspector-body">
        {session.activeTab === 'Activity' && (
          <ActivityTab
            agent={agent}
            draft={session.instructionDraft}
            onDraftChange={(value) =>
              dispatchForAgent({ type: 'set-instruction', value })
            }
            onSubmit={() => {
              onInstruction(agent.id, session.instructionDraft.trim());
              dispatchForAgent({ type: 'clear-instruction' });
            }}
          />
        )}
        {session.activeTab === 'Environments' && <EnvironmentsTab />}
        {session.activeTab === 'Handoff' && (
          <HandoffTab
            agent={agent}
            peers={peers}
            target={session.handoffTarget}
            draft={session.handoffDraft}
            onTargetChange={(value) =>
              dispatchForAgent({ type: 'set-handoff-target', value })
            }
            onDraftChange={(value) =>
              dispatchForAgent({ type: 'set-handoff-draft', value })
            }
            onSubmit={() => {
              onHandoff(agent.id, session.handoffTarget, session.handoffDraft.trim());
              dispatchForAgent({ type: 'clear-handoff' });
            }}
          />
        )}
      </div>
    </section>
  );
}

