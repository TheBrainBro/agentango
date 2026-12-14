import { ArrowLeft, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { ApiConversation } from '../api/contracts';
import { TimelineItem } from '../conversation/TimelineItem';
import { isVisibleEntry } from '../runtime/presentation';
import { conversationEntries } from '../runtime/projection';
import { isBusy } from '../runtime/session';
import type { RuntimeEvent } from '../runtime/contract';
import type { AgentNode } from '../types/canvas';

export type HistoryApi = Pick<AgentangoApi, 'conversations' | 'sessionEvents'>;

type ConversationHistoryProps = {
  agent: AgentNode;
  api: HistoryApi;
  onContinue: (sessionId: string) => Promise<void>;
  onClose: () => void;
};

/** The previous conversations of an agent. One of them can be read, and continued. */
export function ConversationHistory({ agent, api, onContinue, onClose }: ConversationHistoryProps) {
  const [conversations, setConversations] = useState<ApiConversation[] | null>(null);
  const [opened, setOpened] = useState<ApiConversation | null>(null);
  const [events, setEvents] = useState<RuntimeEvent[] | null>(null);
  const [continuing, setContinuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { project, sessionId, sessionStatus } = agent.data;
  // A closed one is no longer in the chat, so it belongs here.
  const current = sessionStatus === 'cancelled' ? undefined : sessionId;

  useEffect(() => {
    let closed = false;
    api.conversations(project, agent.id)
      .then((loaded) => { if (!closed) setConversations(loaded); })
      .catch(() => { if (!closed) setError('The history could not be loaded. Close it and try again.'); });
    return () => { closed = true; };
  }, [agent.id, api, current, project]);

  useEffect(() => {
    if (!opened) return;
    let closed = false;
    setEvents(null);
    api.sessionEvents(project, opened.id)
      .then((loaded) => { if (!closed) setEvents(loaded); })
      .catch(() => { if (!closed) setError('The conversation could not be loaded. Go back and try again.'); });
    return () => { closed = true; };
  }, [api, opened, project]);

  const previous = (conversations ?? [])
    // Without a message there is nothing to read: the agent could not start.
    .filter((conversation) => conversation.id !== current && conversation.firstMessage)
    .sort((left, right) => lastActivity(right).localeCompare(lastActivity(left)));

  const goBack = () => {
    setError(null);
    if (opened) setOpened(null);
    else onClose();
  };

  const continueOpened = async () => {
    if (!opened) return;
    setContinuing(true);
    setError(null);
    try {
      await onContinue(opened.id);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The conversation could not continue. Try again.');
      setContinuing(false);
    }
  };

  const busy = isBusy(agent.data);
  // Without an id of the provider there is nothing to go back to.
  const canContinue = opened?.origin === 'live' && opened.providerSessionId !== '';

  return (
    <section className="conversation" aria-label="Conversation history">
      <header className="history-header">
        <div className="conversation-column">
          <button type="button" onClick={goBack}><ArrowLeft size={14} aria-hidden="true" /> {opened ? 'History' : 'Current conversation'}</button>
          {canContinue && (
            <button type="button" className="history-continue" disabled={busy || continuing} title={busy ? 'Stop the agent first' : 'Continue with its context. The current conversation goes to the history'} onClick={() => void continueOpened()}>
              <RotateCcw size={14} aria-hidden="true" /> Continue
            </button>
          )}
        </div>
      </header>
      <div className="conversation-scroll" role="region" aria-label={opened ? 'Previous conversation' : 'Previous conversations'} tabIndex={0}>
        <div className="conversation-column">
          {error && <p className="field-error" role="alert">{error}</p>}
          {opened ? (
            <>
              <p className="history-date">{formatDate(opened.startedAt)}</p>
              <ol className="activity-timeline">
                {events && conversationEntries(agent.data, events).filter(isVisibleEntry).map((entry) => <TimelineItem key={entry.id} entry={entry} />)}
                {!events && !error && <li className="empty-state">Loading the conversation…</li>}
              </ol>
            </>
          ) : (
            <ul className="history-list">
              {previous.map((conversation) => (
                <li key={conversation.id}>
                  <button type="button" onClick={() => { setError(null); setOpened(conversation); }}>
                    <span>{conversation.firstMessage}</span>
                    <small>{formatDate(lastActivity(conversation))}</small>
                  </button>
                </li>
              ))}
              {previous.length === 0 && !error && <li className="empty-state">{conversations ? 'No previous conversations.' : 'Loading the history…'}</li>}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function lastActivity(conversation: ApiConversation): string {
  return conversation.lastEventAt ?? conversation.startedAt;
}

function formatDate(date: string): string {
  return new Date(date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
