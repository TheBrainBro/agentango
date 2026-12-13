import { Activity, Send } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';

import { presentRuntimeEvent } from '../runtime/presentation';
import { needsNewSession } from '../runtime/session';
import type { AgentNode } from '../types/canvas';

type AgentConversationProps = {
  agent: AgentNode;
  draft: string;
  highlightedActionId?: string | null;
  /** Scrolls with the timeline, above it. */
  children?: ReactNode;
  onDraftChange: (value: string) => void;
  onSubmit: (instruction: string) => void;
  onResolveApproval: (approvalId: string, resolution: 'approved' | 'rejected') => void;
};

const BOTTOM_TOLERANCE_PX = 40;

/** The timeline scrolls. The pending approvals and the composer always stay below it. */
export function AgentConversation({
  agent,
  draft,
  highlightedActionId = null,
  children,
  onDraftChange,
  onSubmit,
  onResolveApproval,
}: AgentConversationProps) {
  const composerId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const highlightedRef = useRef<HTMLElement>(null);
  const followsLatest = useRef(true);
  const startsNewSession = needsNewSession(agent.data);
  const approvals = agent.data.actions?.filter((action) => action.kind === 'approval' && action.resolvable) ?? [];
  const visibleEvents = agent.data.events.flatMap((event, index) => {
    const presentation = presentRuntimeEvent(event);
    return presentation ? [{ key: `${event}-${index}`, presentation }] : [];
  });

  useLayoutEffect(() => {
    followsLatest.current = true;
  }, [agent.id]);

  // Stay on the latest activity, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller && followsLatest.current) scroller.scrollTop = scroller.scrollHeight;
  }, [agent.id, visibleEvents.length]);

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

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const instruction = draft.trim();
    if (!instruction) return;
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
          {children}
          <ol className="activity-timeline">
            {visibleEvents.map(({ key, presentation }) => (
              <li className={`timeline-entry ${presentation.label === 'Error' ? 'is-error' : ''}`} key={key}>
                <span className="timeline-icon"><Activity size={13} /></span>
                <span><small>{presentation.label}</small>{presentation.content}</span>
              </li>
            ))}
            {visibleEvents.length === 0 && <li className="empty-state">No activity yet.</li>}
          </ol>
        </div>
      </div>
      <div className="conversation-dock">
        <div className="conversation-column">
          {approvals.length > 0 && (
            <div className="pending-approvals">
              {approvals.map((approval) => (
                <section
                  key={approval.id}
                  ref={highlightedActionId === approval.id ? highlightedRef : undefined}
                  className={`pending-approval ${highlightedActionId === approval.id ? 'highlighted' : ''}`}
                  aria-label="Approval required"
                >
                  <div><strong>{approval.title}</strong><span>{approval.summary}</span></div>
                  <div className="pending-approval-actions">
                    <button type="button" onClick={() => onResolveApproval(approval.id, 'rejected')}>Reject</button>
                    <button type="button" className="primary" onClick={() => onResolveApproval(approval.id, 'approved')}>Approve</button>
                  </div>
                </section>
              ))}
            </div>
          )}
          <form className="conversation-composer" onSubmit={submit}>
            <label htmlFor={composerId}>What should this agent do next?</label>
            <textarea
              id={composerId}
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              placeholder={startsNewSession ? 'Describe the next task...' : 'Add context or ask for the next step...'}
            />
            <div className="composer-footer">
              <small>{startsNewSession ? 'Starting this task creates a new session.' : 'This continues the current session.'}</small>
              <button className="primary" type="submit" disabled={!draft.trim()}><Send size={15} /> {startsNewSession ? 'Start task' : 'Send'}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
