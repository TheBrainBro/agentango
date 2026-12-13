import { useEffect, useLayoutEffect, useRef } from 'react';

import { isVisibleEntry, progressLabel } from '../runtime/presentation';
import { needsNewSession } from '../runtime/session';
import type { AgentNode } from '../types/canvas';
import { Composer, type ModelOption } from './Composer';
import { PendingApproval } from './PendingApproval';
import { TimelineItem } from './TimelineItem';

type AgentConversationProps = {
  agent: AgentNode;
  draft: string;
  models: ModelOption[];
  highlightedActionId?: string | null;
  onDraftChange: (value: string) => void;
  onModelChange: (model: string) => void;
  onSubmit: (instruction: string) => void;
  onResolveApproval: (approvalId: string, resolution: 'approved' | 'rejected') => void;
};

const BOTTOM_TOLERANCE_PX = 40;

/** The timeline scrolls. The pending approvals and the composer always stay below it. */
export function AgentConversation({
  agent,
  draft,
  models,
  highlightedActionId = null,
  onDraftChange,
  onModelChange,
  onSubmit,
  onResolveApproval,
}: AgentConversationProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const highlightedRef = useRef<HTMLElement>(null);
  const followsLatest = useRef(true);
  const approvals = agent.data.actions?.filter((action) => action.kind === 'approval' && action.resolvable) ?? [];
  const visibleEntries = agent.data.events.filter(isVisibleEntry);
  const progress = progressLabel(agent.data, visibleEntries.at(-1));

  useLayoutEffect(() => {
    followsLatest.current = true;
  }, [agent.id]);

  // Stay on the latest activity, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller && followsLatest.current) scroller.scrollTop = scroller.scrollHeight;
  }, [agent.id, visibleEntries.length, progress]);

  // An approval, a taller composer or a smaller window make the timeline shorter without scrolling it.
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

  const submit = (instruction: string) => {
    followsLatest.current = true;
    onSubmit(instruction);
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
            {visibleEntries.map((entry) => <TimelineItem key={entry.id} entry={entry} />)}
            {visibleEntries.length === 0 && !progress && <li className="empty-state">No activity yet.</li>}
          </ol>
          {progress && <p className="progress-indicator"><span>{progress}</span></p>}
        </div>
      </div>
      <div className="conversation-dock">
        <div className="conversation-column">
          {approvals.length > 0 && (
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
            </div>
          )}
          <Composer
            draft={draft}
            model={agent.data.model ?? ''}
            models={models}
            startsNewSession={needsNewSession(agent.data)}
            onDraftChange={onDraftChange}
            onModelChange={onModelChange}
            onSubmit={submit}
          />
        </div>
      </div>
    </div>
  );
}
