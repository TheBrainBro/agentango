import { Activity, Bot, Brain, CircleAlert, CircleHelp, FilePen, FileText, Globe, MessageSquare, Search, SquareTerminal, Wrench, type LucideIcon } from 'lucide-react';

import { entryLabel } from '../runtime/presentation';
import type { QuestionRecord, TimelineEntry, ToolKind } from '../types/canvas';
import { Markdown } from './Markdown';

const toolIcons: Record<ToolKind, LucideIcon> = {
  command: SquareTerminal,
  read: FileText,
  edit: FilePen,
  search: Search,
  web: Globe,
  agent: Bot,
  reasoning: Brain,
  tool: Wrench,
};

function entryIcon({ type, tool }: TimelineEntry): LucideIcon {
  if (type === 'assistant') return MessageSquare;
  if (type === 'error') return CircleAlert;
  return (tool && toolIcons[tool.kind]) ?? Activity;
}

export function TimelineItem({ entry }: { entry: TimelineEntry }) {
  const label = entryLabel(entry);
  if (entry.type === 'user') {
    return <li className="timeline-entry is-user"><span className="sr-only">{label}: </span><p>{entry.content}</p></li>;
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
        <small>{label}</small>
        {entry.tool?.detail
          // One line until the user opens it: the approval is the place to read all of a command.
          ? <details className="tool-detail"><summary><code>{entry.tool.detail}</code></summary></details>
          : entry.type === 'assistant' ? <Markdown text={entry.content} /> : <span>{entry.content}</span>}
      </div>
    </li>
  );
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
