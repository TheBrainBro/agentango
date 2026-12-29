import { Activity, ChevronRight, CircleAlert, CircleHelp, MessageSquare, PackageOpen, type LucideIcon } from 'lucide-react';

import { entryLabel } from '../runtime/presentation';
import type { DiscardReason } from '../runtime/contract';
import type { QuestionRecord, TimelineEntry, ToolKind, ToolResult } from '../types/canvas';
import { itemText } from '../coordination/items';
import { SenderTurn } from '../coordination/SenderTurn';
import { FileChip } from './FileAttachments';
import { isImage } from './attachments';
import { Markdown } from './Markdown';
import { toolIcons } from './toolIcons';

function entryIcon({ type, tool }: TimelineEntry): LucideIcon {
  if (type === 'assistant') return MessageSquare;
  if (type === 'error') return CircleAlert;
  return (tool && toolIcons[tool.kind]) ?? Activity;
}

/** What the user can do with a message that the agent has not received. Without them it only says so. */
export type QueuedMessageActions = {
  onEdit?: (entry: TimelineEntry) => void;
  onRemove?: (entry: TimelineEntry) => void;
};

export function TimelineItem({ entry, onEdit, onRemove }: { entry: TimelineEntry } & QueuedMessageActions) {
  const label = entryLabel(entry);
  if (entry.received) {
    return (
      <li className="timeline-entry is-received">
        <span className="timeline-icon"><PackageOpen size={13} aria-hidden="true" /></span>
        <div>
          <small>{label}</small>
          <p>{itemText(entry.content, entry.received.requestedBy)}</p>
          <SenderTurn sender={entry.received.senderName} request={entry.received.senderRequest} response={entry.received.senderResponse} />
        </div>
      </li>
    );
  }
  if (entry.type === 'user' && entry.sending) {
    const unconfirmed = entry.sending.status === 'unconfirmed';
    return (
      <li className={`timeline-entry is-user is-sending ${unconfirmed ? 'is-unconfirmed' : ''}`}>
        <div className="user-message">
          <span className="sr-only">{label}: </span>
          {entry.content && <p>{entry.content}</p>}
          {/* Shown as sent: only a message that takes long says so. */}
          {unconfirmed && (
            <div className="queued-note" role="status">
              <span title="Agentango has not confirmed this message yet. It can still arrive.">Not confirmed yet</span>
            </div>
          )}
        </div>
      </li>
    );
  }
  if (entry.type === 'user' && entry.queue) {
    const { queue } = entry;
    return (
      <li className={`timeline-entry is-user is-${queue.status}`}>
        <div className="user-message">
          <span className="sr-only">{label}: </span>
          {entry.attachments?.length ? <SentFiles entry={entry} /> : null}
          {entry.content && <p>{entry.content}</p>}
          <div className="queued-note">
            <span>{queue.status === 'queued' ? 'Waiting for the agent to finish' : discardNotes[queue.reason]}</span>
            {onEdit && <button type="button" className="text-button" onClick={() => onEdit(entry)}>{queue.status === 'queued' ? 'Edit' : 'Edit and send'}</button>}
            {onRemove && queue.status === 'queued' && <button type="button" className="text-button" onClick={() => onRemove(entry)}>Remove</button>}
          </div>
        </div>
      </li>
    );
  }
  if (entry.type === 'user') {
    if (!entry.attachments?.length) return <li className="timeline-entry is-user"><span className="sr-only">{label}: </span><p>{entry.content}</p></li>;
    return (
      <li className="timeline-entry is-user">
        <div className="user-message">
          <span className="sr-only">{label}: </span>
          <SentFiles entry={entry} />
          {/* A message can be only files. */}
          {entry.content && <p>{entry.content}</p>}
        </div>
      </li>
    );
  }
  if (entry.question) {
    return (
      <li className="timeline-entry is-question">
        <span className="timeline-icon"><CircleHelp size={13} aria-hidden="true" /></span>
        <div><small>{label}</small><AnsweredQuestions record={entry.question} /></div>
      </li>
    );
  }
  const Icon = entryIcon(entry);
  return (
    <li className={`timeline-entry is-${entry.type}`}>
      <span className="timeline-icon"><Icon size={13} aria-hidden="true" /></span>
      <div>
        <small>{label}{entry.result && resultMarks[entry.result.status] && <span className={`tool-mark is-${entry.result.status}`}> · {resultMarks[entry.result.status]}</span>}</small>
        {entry.tool && (entry.tool.detail || entry.result)
          ? <ToolDetails entry={entry} />
          : entry.type === 'assistant' ? <Markdown text={entry.content} /> : <span>{entry.content}</span>}
      </div>
    </li>
  );
}

const discardNotes: Record<DiscardReason, string> = {
  stopped: 'Not sent: you stopped the agent',
  failed: 'Not sent: the agent stopped with an error',
  cancelled: 'Not sent: the conversation ended',
  restarted: 'Not sent: Agentango restarted',
};

function SentFiles({ entry }: { entry: TimelineEntry }) {
  return (
    <ul className="message-images" aria-label="Attached files">
      {entry.attachments?.map((attachment) => (
        <li key={attachment.id}>
          {isImage(attachment)
            ? <a href={attachment.url} target="_blank" rel="noreferrer" title={attachment.name}><img src={attachment.url} alt={attachment.name} loading="lazy" /></a>
            : <a className="message-file" href={attachment.url} download={attachment.name} title={`Download ${attachment.name}`}><FileChip name={attachment.name} size={attachment.size} /></a>}
        </li>
      ))}
    </ul>
  );
}

const resultMarks: Record<ToolResult['status'], string> = { completed: '', failed: 'Failed', rejected: 'Rejected' };

/** One line until the user opens it. */
function ToolDetails({ entry: { tool, content, result } }: { entry: TimelineEntry }) {
  const isReasoning = tool?.kind === 'reasoning' && result;
  return (
    <details className="tool-detail">
      <summary>
        <ChevronRight size={12} aria-hidden="true" />
        {isReasoning ? <span>{result.output}</span> : <code>{tool?.detail || content}</code>}
      </summary>
      {!isReasoning && result && (result.output
        ? <pre className="terminal" tabIndex={0} aria-label="Result"><code>{result.output}</code></pre>
        : <p>{emptyResult(tool?.kind, result.status)}</p>)}
      {result?.truncated && <p>Too long to keep: only the beginning and the end are shown.</p>}
    </details>
  );
}

function emptyResult(kind: ToolKind | undefined, status: ToolResult['status']): string {
  if (status === 'rejected') return 'It did not run.';
  if (status === 'failed') return 'It failed without saying why.';
  return kind === 'read' || kind === 'edit' ? 'Agentango does not keep the content of files.' : 'No output.';
}

function AnsweredQuestions({ record }: { record: QuestionRecord }) {
  return (
    <dl className="answered-questions">
      {record.questions.map((question, index) => {
        const answer = record.status === 'answered' && !record.response && !question.isSecret ? record.answers?.[index]?.join(', ') : undefined;
        return (
          <div key={index}>
            <dt>{question.question}</dt>
            <dd className={answer ? '' : 'is-note'}>{answer ?? answerNote(record, question.isSecret)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function answerNote({ status, response }: QuestionRecord, isSecret: boolean): string {
  if (status === 'skipped') return 'Skipped';
  if (status !== 'answered') return 'Not answered';
  if (response) return 'Answered in your message';
  return isSecret ? 'Hidden answer' : 'Answered';
}
