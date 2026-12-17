import type { AnswerDraft } from '../conversation/answers';

export const inspectorTabs = ['Activity', 'Changes', 'Promotions', 'Handoff'] as const;
export type InspectorTab = (typeof inspectorTabs)[number];

export type AgentInspectorSession = {
  activeTab: InspectorTab;
  instructionDraft: string;
  /** The images that go with the draft. */
  attachmentDraft: File[];
  /** What is marked in each pending question, so it stays when the view changes. */
  answerDrafts: Record<string, AnswerDraft[]>;
};

export type InspectorState = {
  docked: boolean;
  sessions: Record<string, AgentInspectorSession>;
};

export type InspectorAction =
  | { type: 'set-docked'; docked: boolean }
  | { type: 'set-tab'; agentId: string; tab: InspectorTab }
  | { type: 'set-instruction'; agentId: string; value: string }
  | { type: 'set-attachments'; agentId: string; attachments: File[] }
  | { type: 'clear-instruction'; agentId: string }
  | { type: 'set-answers'; agentId: string; questionId: string; drafts: AnswerDraft[] }
  | { type: 'restore-instruction'; agentId: string; value: string; attachments?: File[] };

const emptySession: AgentInspectorSession = {
  activeTab: 'Activity',
  instructionDraft: '',
  attachmentDraft: [],
  answerDrafts: {},
};

export const initialInspectorState: InspectorState = {
  docked: false,
  sessions: {},
};

export function getInspectorSession(
  state: InspectorState,
  agentId: string,
): AgentInspectorSession {
  return state.sessions[agentId] ?? emptySession;
}

function updateSession(
  state: InspectorState,
  agentId: string,
  update: Partial<AgentInspectorSession>,
): InspectorState {
  return {
    ...state,
    sessions: {
      ...state.sessions,
      [agentId]: {
        ...getInspectorSession(state, agentId),
        ...update,
      },
    },
  };
}

export function inspectorReducer(
  state: InspectorState,
  action: InspectorAction,
): InspectorState {
  switch (action.type) {
    case 'set-docked':
      return { ...state, docked: action.docked };
    case 'set-tab':
      return updateSession(state, action.agentId, { activeTab: action.tab });
    case 'set-instruction':
      return updateSession(state, action.agentId, { instructionDraft: action.value });
    case 'set-attachments':
      return updateSession(state, action.agentId, { attachmentDraft: action.attachments });
    case 'clear-instruction':
      return updateSession(state, action.agentId, { instructionDraft: '', attachmentDraft: [] });
    case 'set-answers':
      return updateSession(state, action.agentId, {
        answerDrafts: { ...getInspectorSession(state, action.agentId).answerDrafts, [action.questionId]: action.drafts },
      });
    case 'restore-instruction': {
      // Never over something written or attached in the meantime.
      const session = getInspectorSession(state, action.agentId);
      return session.instructionDraft || session.attachmentDraft.length > 0
        ? state
        : updateSession(state, action.agentId, { instructionDraft: action.value, attachmentDraft: action.attachments ?? [] });
    }
  }
}

