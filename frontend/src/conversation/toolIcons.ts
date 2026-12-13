import { Bot, Brain, FilePen, FileText, Globe, Search, SquareTerminal, Wrench, type LucideIcon } from 'lucide-react';

import type { ToolKind } from '../types/canvas';

export const toolIcons: Record<ToolKind, LucideIcon> = {
  command: SquareTerminal,
  read: FileText,
  edit: FilePen,
  search: Search,
  web: Globe,
  agent: Bot,
  reasoning: Brain,
  tool: Wrench,
};
