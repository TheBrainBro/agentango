import type { XYPosition } from '@xyflow/react';

import type { AgentNode, AgentProvider } from '../types/canvas';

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
  provider: 'Claude',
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

function taskFromInstruction(instruction: string): string {
  const firstLine = instruction.trim().split('\n')[0];
  return firstLine.length > 72 ? `${firstLine.slice(0, 69)}...` : firstLine;
}

export function createAgentNode(
  draft: AgentDraft,
  position: XYPosition,
  id: string,
): AgentNode {
  const name = draft.name.trim();
  const project = draft.project.trim();
  const repository = draft.repository.trim();
  const instruction = draft.instruction.trim();

  return {
    id,
    type: 'agent',
    position,
    ariaRole: 'button',
    data: {
      name,
      provider: draft.provider,
      project,
      repository,
      definition: instruction,
      status: 'Idle',
      task: taskFromInstruction(instruction),
      events: ['Demo agent created', `Initial instruction: ${instruction}`],
      origin: 'simulated',
    },
  };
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

