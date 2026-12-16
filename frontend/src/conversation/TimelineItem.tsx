import { Activity, ChevronRight, CircleAlert, CircleHelp, MessageSquare, PackageOpen, type LucideIcon } from 'lucide-react';

import { entryLabel } from '../runtime/presentation';
import type { QuestionRecord, TimelineEntry, ToolKind, ToolResult } from '../types/canvas';
import { itemText } from '../coordination/items';
import { SenderTurn } from '../coordination/SenderTurn';
import { Markdown } from './Markdown';
import { toolIcons } from './toolIcons';

function entryIcon({ type, tool }: TimelineEntry): LucideIcon {
  if (type === 'assistant') return MessageSquare;
  if (type === 'error') return CircleAlert;
  return (tool && toolIcons[tool.kind]) ?? Activity;
}

export function TimelineItem({ entry }: { entry: TimelineEntry }) {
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
  if (entry.type === 'user') {
    if (!entry.attachments?.length) return <li className="timeline-entry is-user"><span className="sr-only">{label}: </span><p>{entry.content}</p></li>;
    return (
      <li className="timeline-entry is-user">
        <div className="user-message">
          <span className="sr-only">{label}: </span>
          <ul className="message-images" aria-label="Attached images">
            {entry.attachments.map((image) => (
              <li key={image.id}><a href={image.url} target="_blank" rel="noreferrer" title={image.name}><img src={image.url} alt={image.name} loading="lazy" /></a></li>
            ))}
          </ul>
          <p>{entry.content}</p>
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
