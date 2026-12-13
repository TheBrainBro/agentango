import { Activity, Bot, Brain, CircleAlert, FilePen, FileText, Globe, MessageSquare, Search, SquareTerminal, Wrench, type LucideIcon } from 'lucide-react';

import { entryLabel } from '../runtime/presentation';
import type { TimelineEntry, ToolKind } from '../types/canvas';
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
