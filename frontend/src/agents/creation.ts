import type { AgentProvider } from '../types/canvas';

export type AgentDraft = {
  name: string;
  provider: AgentProvider;
  project: string;
  repository: string;
  instruction: string;
};

export type AgentDraftErrors = Partial<Record<keyof AgentDraft, string>>;

export const emptyAgentDraft: AgentDraft = {
  name: '',
  provider: 'Simulator',
  project: '',
  repository: '',
  instruction: '',
};

export function validateAgentDraft(draft: AgentDraft): AgentDraftErrors {
  const errors: AgentDraftErrors = {};

  if (!draft.name.trim()) errors.name = 'Enter a descriptive agent name.';
  if (!draft.project.trim()) errors.project = 'Choose or enter a project.';
  if (!draft.repository.trim()) errors.repository = 'Choose or enter a repository.';
  if (!draft.instruction.trim()) errors.instruction = 'Enter an initial instruction.';

  return errors;
}

export function clampContextMenuPosition(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const menuWidth = 208;
  const menuHeight = 48;
  const margin = 12;

  return {
    left: Math.max(margin, Math.min(clientX, viewportWidth - menuWidth - margin)),
    top: Math.max(margin, Math.min(clientY, viewportHeight - menuHeight - margin)),
  };
}

