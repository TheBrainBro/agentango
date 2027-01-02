import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import { currentEntries, progressLabel } from '../runtime/presentation';
import { pendingActions } from '../runtime/projection';
import { needsNewSession } from '../runtime/session';
import type { AgentNode, TimelineEntry } from '../types/canvas';
import type { AgentangoApi } from '../api/client';
import type { ModelOption } from '../api/contracts';
import { preferencesOf, type AgentPreferences } from '../preferences/preferences';
import { Composer } from './Composer';
import type { AnswerDraft } from './answers';
import { PendingApproval } from './PendingApproval';
import { PendingQuestion, type QuestionReply } from './PendingQuestion';
import { TimelineItem } from './TimelineItem';

export type QueuedMessageAction = 'edit' | 'remove';

export type CommandsApi = Pick<AgentangoApi, 'agentCommands'>;

type AgentConversationProps = {
  api: CommandsApi;
  agent: AgentNode;
  draft: string;
  attachments: File[];
  answerDrafts: Record<string, AnswerDraft[]>;
  models: ModelOption[];
  highlightedActionId?: string | null;
  onDraftChange: (value: string) => void;
  onAttachmentsChange: (attachments: File[]) => void;
  onPreferencesChange: (preferences: AgentPreferences) => void;
  onSubmit: (instruction: string, attachments?: File[]) => void;
  onResolveApproval: (approvalId: string, resolution: 'approved' | 'rejected') => void;
  onAnswersChange: (questionId: string, drafts: AnswerDraft[]) => void;
  onResolveQuestion: (questionId: string, reply: QuestionReply) => void;
  /** For a message that the agent has not received. */
  onQueuedMessage?: (entry: TimelineEntry, action: QueuedMessageAction) => void;
};

const BOTTOM_TOLERANCE_PX = 40;

/** The timeline scrolls. The pending approvals, the questions and the composer always stay below it. */
export function AgentConversation({
  api,
  agent,
  draft,
  attachments,
  answerDrafts,
  models,
  highlightedActionId = null,
  onDraftChange,
  onAttachmentsChange,
  onPreferencesChange,
  onSubmit,
  onResolveApproval,
  onAnswersChange,
  onResolveQuestion,
  onQueuedMessage,
}: AgentConversationProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const highlightedRef = useRef<HTMLElement & HTMLFormElement>(null);
  const followsLatest = useRef(true);
  const approvals = pendingActions(agent.data).filter((action) => action.kind === 'approval' && action.resolvable);
  const questions = pendingActions(agent.data).filter((action) => action.kind === 'question');
  const entries = currentEntries(agent.data);
  // The messages that wait go below what the agent is doing, because they come after it.
  const visibleEntries = entries.filter((entry) => entry.queue?.status !== 'queued');
  const waiting = entries.filter((entry) => entry.queue?.status === 'queued');
  const progress = progressLabel(agent.data, visibleEntries.at(-1));
  const messageActions = onQueuedMessage && {
    onEdit: (entry: TimelineEntry) => onQueuedMessage(entry, 'edit'),
    onRemove: (entry: TimelineEntry) => onQueuedMessage(entry, 'remove'),
  };

  useLayoutEffect(() => {
    followsLatest.current = true;
  }, [agent.id]);

  // Stay on the latest activity, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller && followsLatest.current) scroller.scrollTop = scroller.scrollHeight;
  }, [agent.id, entries.length, progress]);

  // An approval, a question, a taller composer or a smaller window make the timeline shorter without scrolling it.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const observer = new ResizeObserver(() => {
      if (followsLatest.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (highlightedActionId) highlightedRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [highlightedActionId]);

  const { project, provider } = agent.data;
  const loadCommands = useCallback(() => api.agentCommands(project, agent.id), [agent.id, api, project]);

  const submit = (instruction: string, sent?: File[]) => {
    followsLatest.current = true;
    if (sent) onSubmit(instruction, sent);
    else onSubmit(instruction);
  };

  return (
    <div className="conversation">
      <div
        className="conversation-scroll"
        ref={scrollRef}
        role="region"
        aria-label="Activity timeline"
        tabIndex={0}
        onScroll={({ currentTarget }) => {
          followsLatest.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < BOTTOM_TOLERANCE_PX;
        }}
      >
        <div className="conversation-column">
          <ol className="activity-timeline">
            {visibleEntries.map((entry) => <TimelineItem key={entry.id} entry={entry} {...messageActions} />)}
            {entries.length === 0 && !progress && <li className="empty-state">{agent.data.historyMissing ? 'Loading the conversation…' : 'No activity yet.'}</li>}
          </ol>
          {progress && <p className="progress-indicator"><span>{progress}</span></p>}
          {waiting.length > 0 && (
            <ol className="activity-timeline queued-messages" aria-label="Messages waiting for the agent">
              {waiting.map((entry) => <TimelineItem key={entry.id} entry={entry} {...messageActions} />)}
            </ol>
          )}
        </div>
      </div>
      <div className="conversation-dock">
        <div className="conversation-column">
          {approvals.length > 1 && (
            <div className="approve-all">
              <span>{approvals.length} approvals are waiting</span>
              {/* Only the ones on screen: a request that arrives later has its own card. */}
              <button type="button" onClick={() => approvals.forEach(({ id }) => onResolveApproval(id, 'approved'))}>Approve all ({approvals.length})</button>
            </div>
          )}
          {approvals.length + questions.length > 0 && (
            <div className="pending-approvals">
              {approvals.map((approval) => (
                <PendingApproval
                  key={approval.id}
                  ref={highlightedActionId === approval.id ? highlightedRef : undefined}
                  approval={approval}
                  highlighted={highlightedActionId === approval.id}
                  onResolve={(resolution) => onResolveApproval(approval.id, resolution)}
                />
              ))}
              {questions.map((question) => (
                <PendingQuestion
                  key={question.id}
                  ref={highlightedActionId === question.id ? highlightedRef : undefined}
                  action={question}
                  drafts={answerDrafts[question.id] ?? []}
                  highlighted={highlightedActionId === question.id}
                  onDraftsChange={(drafts) => onAnswersChange(question.id, drafts)}
                  onResolve={(reply) => onResolveQuestion(question.id, reply)}
                />
              ))}
            </div>
          )}
          <Composer
            // The commands depend on the folder of the agent.
            key={agent.id}
            loadCommands={provider === 'Claude Code' ? loadCommands : undefined}
            draft={draft}
            attachments={attachments}
            onAttachmentsChange={onAttachmentsChange}
            preferences={preferencesOf(agent.data)}
            models={models}
            provider={provider}
            startsNewSession={needsNewSession(agent.data)}
            answersQuestion={questions.length > 0}
            onDraftChange={onDraftChange}
            onPreferencesChange={onPreferencesChange}
            onSubmit={submit}
            dictationContext={{ title: agent.data.name, description: [agent.data.projectName, agent.data.repository, agent.data.workspace?.branch].filter(Boolean).join(' ') }}
          />
        </div>
      </div>
    </div>
  );
}
