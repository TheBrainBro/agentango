import { ArrowRight, Maximize2, PanelRight, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import type { AgentNode } from '../types/canvas';
import { AgentState } from '../conversation/AgentState';
import type { ModelOption } from '../conversation/Composer';
import type { QuestionReply } from '../conversation/PendingQuestion';
import { ActivityTab } from './ActivityTab';
import { EnvironmentsTab } from './EnvironmentsTab';
import {
  inspectorTabs,
  type AgentInspectorSession,
  type InspectorAction,
} from './state';

type AgentInspectorProps = {
  agent: AgentNode;
  docked: boolean;
  models: ModelOption[];
  session: AgentInspectorSession;
  onAction: (action: InspectorAction) => void;
  onClose: () => void;
  onInstruction: (agentId: string, instruction: string) => void;
  onModelChange: (agentId: string, model: string) => void;
  onOpenFocus: () => void;
  onResolveApproval: (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => void;
  onResolveQuestion: (agentId: string, questionId: string, reply: QuestionReply) => Promise<boolean>;
};

type AgentScopedAction =
  | { type: 'set-tab'; tab: AgentInspectorSession['activeTab'] }
  | { type: 'set-instruction'; value: string }
  | { type: 'clear-instruction' };

export function AgentInspector({
  agent,
  docked,
  models,
  session,
  onAction,
  onClose,
  onInstruction,
  onModelChange,
  onOpenFocus,
  onResolveApproval,
  onResolveQuestion,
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
        <div className="mark small agent-initials">
          {agent.data.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()}
        </div>
        <div className="grow">
          <div className="inspector-title"><strong id="agent-inspector-title">{agent.data.name}</strong><AgentState data={agent.data} /></div>
          <small>{agent.data.projectName ?? agent.data.project}</small>
        </div>
        <button type="button" className="open-focus" onClick={onOpenFocus}>
          Focus <ArrowRight size={15} />
        </button>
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
            answerDrafts={session.answerDrafts}
            models={models}
            onModelChange={(model) => onModelChange(agent.id, model)}
            onDraftChange={(value) =>
              dispatchForAgent({ type: 'set-instruction', value })
            }
            onSubmit={(instruction) => {
              onInstruction(agent.id, instruction);
              dispatchForAgent({ type: 'clear-instruction' });
            }}
            onResolveApproval={(approvalId, resolution) => onResolveApproval(agent.id, approvalId, resolution)}
            onAnswersChange={(questionId, drafts) => onAction({ type: 'set-answers', agentId: agent.id, questionId, drafts })}
            onResolveQuestion={(questionId, reply) => onResolveQuestion(agent.id, questionId, reply)}
          />
        )}
        {session.activeTab === 'Environments' && <EnvironmentsTab />}
      </div>
    </section>
  );
}

