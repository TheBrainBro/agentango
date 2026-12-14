import type { AgentProvider } from '../types/canvas';

export type AgentDraft = {
  name: string;
  provider: AgentProvider;
  model: string;
  reasoningEffort: string;
  approvalMode: 'ask' | 'auto_review';
  project: string;
  repository: string;
  /** Its own branch and folder, when the codebase allows it. */
  ownWorktree: boolean;
  /** Empty is the branch that the project folder is in. */
  baseBranch: string;
  instruction: string;
};

export type AgentDraftErrors = Partial<Record<keyof AgentDraft, string>>;

export const emptyAgentDraft: AgentDraft = {
  name: '',
  provider: 'Claude Code',
  model: '',
  reasoningEffort: '',
  approvalMode: 'ask',
  project: '',
  repository: '',
  ownWorktree: true,
  baseBranch: '',
  instruction: '',
};

export function validateAgentDraft(draft: AgentDraft): AgentDraftErrors {
  const errors: AgentDraftErrors = {};

  if (!draft.name.trim()) errors.name = 'Enter an agent name.';
  if (!draft.provider.trim()) errors.provider = 'Choose an available provider.';
  if (!draft.project.trim()) errors.project = 'Choose a project.';
  if (!draft.repository.trim()) errors.repository = 'Choose a codebase.';
  if (!draft.instruction.trim()) errors.instruction = 'Describe the first task.';

  return errors;
}

export function clampContextMenuPosition(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const menuWidth = 208;
  const menuHeight = 84;
  const margin = 12;

  return {
    left: Math.max(margin, Math.min(clientX, viewportWidth - menuWidth - margin)),
    top: Math.max(margin, Math.min(clientY, viewportHeight - menuHeight - margin)),
  };
}

