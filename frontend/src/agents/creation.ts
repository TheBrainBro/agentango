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
  /** Each handoff or review that it receives starts a conversation of its own. */
  newConversationPerTask: boolean;
  instruction: string;
  /** The images of the first instruction. */
  attachments: File[];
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
  newConversationPerTask: false,
  instruction: '',
  attachments: [],
};

/** What a new agent is asked first. */
export type FirstMessage = { instruction: string; attachments?: File[] };

/**
 * Starts the first session of a new agent, if it was given text or images. The agent exists already,
 * so a rejected message goes to `restore`, to be sent again from its composer, and the error goes on.
 */
export async function startFirstTask<Session>(
  draft: Pick<AgentDraft, 'instruction' | 'attachments'>,
  start: (message: FirstMessage) => Promise<Session>,
  restore: (message: FirstMessage) => void,
): Promise<{ session: Session; message: FirstMessage } | null> {
  const message: FirstMessage = { instruction: draft.instruction.trim() };
  if (draft.attachments.length > 0) message.attachments = draft.attachments;
  // Without it, the agent waits for the user or for the work of another agent.
  if (!message.instruction && !message.attachments) return null;
  try {
    return { session: await start(message), message };
  } catch (error) {
    restore(message);
    throw error;
  }
}

export function validateAgentDraft(draft: AgentDraft): AgentDraftErrors {
  const errors: AgentDraftErrors = {};

  if (!draft.name.trim()) errors.name = 'Enter an agent name.';
  if (!draft.provider.trim()) errors.provider = 'Choose an available provider.';
  if (!draft.project.trim()) errors.project = 'Choose a project.';
  if (!draft.repository.trim()) errors.repository = 'Choose a codebase.';

  return errors;
}

// As they are in style.css.
const MENU_ITEM_HEIGHT = 35;
const MENU_PADDING = 12;

export function clampContextMenuPosition(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
  itemCount: number,
): { left: number; top: number } {
  const menuWidth = 208;
  const menuHeight = itemCount * MENU_ITEM_HEIGHT + MENU_PADDING;
  const margin = 12;

  return {
    left: Math.max(margin, Math.min(clientX, viewportWidth - menuWidth - margin)),
    top: Math.max(margin, Math.min(clientY, viewportHeight - menuHeight - margin)),
  };
}

