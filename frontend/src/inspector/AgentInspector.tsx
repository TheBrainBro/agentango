import { Archive, ArrowRight, Ellipsis, History, Maximize2, PanelRight, Pencil, Square, SquarePen, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { AgentFace } from '../agents/AgentFace';
import { AgentName } from '../agents/AgentName';
import type { AgentNode, TimelineEntry } from '../types/canvas';
import type { CommandsApi, QueuedMessageAction } from '../conversation/AgentConversation';
import { AgentState } from '../conversation/AgentState';
import { ContextUsage } from '../conversation/ContextUsage';
import type { ModelOption, Promotion, TaskSettings } from '../api/contracts';
import type { AgentPreferences } from '../preferences/preferences';
import type { QuestionReply } from '../conversation/PendingQuestion';
import { ConversationHistory, type HistoryApi } from '../history/ConversationHistory';
import { MenuButton, type MenuItem } from '../menu/Menu';
import { isBusy, needsNewSession } from '../runtime/session';
import { ActivityTab } from './ActivityTab';
import { ChangesTab, type ChangesApi } from './ChangesTab';
import { HandoffTab, type CoordinationProps } from './HandoffTab';
import type { PromotionsApi } from './PromotionsPanel';
import { PromotionsTab } from './PromotionsTab';
import {
  inspectorTabs,
  type AgentInspectorSession,
  type InspectorAction,
} from './state';

type AgentInspectorProps = {
  api: HistoryApi & CommandsApi & ChangesApi & PromotionsApi;
  agent: AgentNode;
  coordination: CoordinationProps;
  promotions: Promotion[];
  onPromotionChange: (promotion: Promotion) => void;
  docked: boolean;
  models: ModelOption[];
  session: AgentInspectorSession;
  onAction: (action: InspectorAction) => void;
  onClose: () => void;
  onInstruction: (agentId: string, instruction: string, attachments?: File[]) => void;
  onPreferencesChange: (agentId: string, preferences: AgentPreferences) => void;
  onTaskSettingChange: (agentId: string, setting: keyof TaskSettings, value: boolean) => void;
  onRename: (agentId: string, name: string) => Promise<void>;
  onStop: (agentId: string) => void;
  onNewConversation: (agentId: string) => void;
  onContinueConversation: (agentId: string, sessionId: string) => Promise<void>;
  onArchive: (agentId: string) => void;
  onDelete: (agentId: string) => void;
  onRestoreWorkspace: (agentId: string) => Promise<void>;
  onOpenFocus: () => void;
  onResolveApproval: (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => void;
  onResolveQuestion: (agentId: string, questionId: string, reply: QuestionReply) => void;
  onQueuedMessage: (agentId: string, entry: TimelineEntry, action: QueuedMessageAction) => void;
};

type AgentScopedAction =
  | { type: 'set-tab'; tab: AgentInspectorSession['activeTab'] }
  | { type: 'set-instruction'; value: string }
  | { type: 'set-attachments'; attachments: File[] }
  | { type: 'clear-instruction' };

export function AgentInspector({
  api,
  agent,
  coordination,
  promotions,
  onPromotionChange,
  docked,
  models,
  session,
  onAction,
  onClose,
  onInstruction,
  onPreferencesChange,
  onTaskSettingChange,
  onRename,
  onStop,
  onNewConversation,
  onContinueConversation,
  onArchive,
  onDelete,
  onRestoreWorkspace,
  onOpenFocus,
  onResolveApproval,
  onResolveQuestion,
  onQueuedMessage,
}: AgentInspectorProps) {
  // Of one agent, so another one opens with its conversation.
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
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

  const busy = isBusy(agent.data);
  const disabledReason = busy ? 'Stop the agent first' : undefined;
  const menuItems: MenuItem[] = [
    ...(needsNewSession(agent.data) ? [] : [{ label: 'New conversation', icon: SquarePen, disabledReason, onSelect: () => { setHistoryOf(null); onNewConversation(agent.id); } }]),
    { label: 'Rename', icon: Pencil, onSelect: () => setRenaming(agent.id) },
    { label: 'History', icon: History, onSelect: () => { dispatchForAgent({ type: 'set-tab', tab: 'Activity' }); setHistoryOf(agent.id); } },
    { label: 'Archive', icon: Archive, disabledReason, onSelect: () => onArchive(agent.id) },
    { label: 'Delete', icon: Trash2, disabledReason, danger: true, onSelect: () => onDelete(agent.id) },
  ];

  return (
    <section
      className={`inspector ${docked ? 'docked' : 'floating'}`}
      role={docked ? 'complementary' : 'dialog'}
      aria-modal={docked ? undefined : true}
      aria-labelledby="agent-inspector-title"
    >
      <header className="inspector-header">
        <AgentFace seed={agent.id} status={agent.data.status} />
        <div className="grow">
          <div className="inspector-title"><AgentName as="strong" id="agent-inspector-title" name={agent.data.name} editing={renaming === agent.id} onEditingChange={(editing) => setRenaming(editing ? agent.id : null)} onRename={(name) => onRename(agent.id, name)} /><AgentState data={agent.data} /></div>
          <small>{agent.data.projectName ?? agent.data.project}</small>
          <ContextUsage data={agent.data} />
        </div>
        {busy && (
          <button type="button" className="danger-ghost" title="Stop the agent and keep the conversation" disabled={agent.data.sessionStatus === 'cancelling'} onClick={() => onStop(agent.id)}>
            <Square size={14} aria-hidden="true" /> <span className={docked ? 'sr-only' : undefined}>Stop</span>
          </button>
        )}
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
        <MenuButton label="More actions" iconOnly items={menuItems}><Ellipsis size={18} aria-hidden="true" /></MenuButton>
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
        {session.activeTab === 'Activity' && historyOf === agent.id && (
          <div className="inspector-activity" role="tabpanel" aria-label="Activity">
            <ConversationHistory key={agent.id} agent={agent} api={api} onContinue={(sessionId) => onContinueConversation(agent.id, sessionId)} onClose={() => setHistoryOf(null)} />
          </div>
        )}
        {session.activeTab === 'Activity' && historyOf !== agent.id && (
          <ActivityTab
            api={api}
            agent={agent}
            draft={session.instructionDraft}
            attachments={session.attachmentDraft}
            answerDrafts={session.answerDrafts}
            models={models}
            onRestoreWorkspace={() => onRestoreWorkspace(agent.id)}
            onPreferencesChange={(preferences) => onPreferencesChange(agent.id, preferences)}
            onDraftChange={(value) =>
              dispatchForAgent({ type: 'set-instruction', value })
            }
            onAttachmentsChange={(attachments) => dispatchForAgent({ type: 'set-attachments', attachments })}
            onSubmit={(instruction, attachments) => {
              onInstruction(agent.id, instruction, attachments);
              dispatchForAgent({ type: 'clear-instruction' });
            }}
            onResolveApproval={(approvalId, resolution) => onResolveApproval(agent.id, approvalId, resolution)}
            onAnswersChange={(questionId, drafts) => onAction({ type: 'set-answers', agentId: agent.id, questionId, drafts })}
            onResolveQuestion={(questionId, reply) => onResolveQuestion(agent.id, questionId, reply)}
onQueuedMessage={(entry, action) => onQueuedMessage(agent.id, entry, action)}
          />
        )}
        {session.activeTab === 'Changes' && <ChangesTab key={agent.id} api={api} projectId={agent.data.project} agentId={agent.id} />}
        {session.activeTab === 'Promotions' && <PromotionsTab key={agent.id} api={api} projectId={agent.data.project} agentId={agent.id} promotions={promotions} onPromotionChange={onPromotionChange} />}
        {session.activeTab === 'Handoff' && <HandoffTab agentId={agent.id} newConversationPerTask={agent.data.newConversationPerTask ?? false} waitForAll={agent.data.waitForAll ?? false} onTaskSettingChange={(setting, value) => onTaskSettingChange(agent.id, setting, value)} {...coordination} />}
      </div>
    </section>
  );
}

