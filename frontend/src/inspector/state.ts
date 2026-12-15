import type { AnswerDraft } from '../conversation/answers';

export const inspectorTabs = ['Activity', 'Environments', 'Handoff'] as const;
export type InspectorTab = (typeof inspectorTabs)[number];

export type AgentInspectorSession = {
  activeTab: InspectorTab;
  instructionDraft: string;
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
  | { type: 'clear-instruction'; agentId: string }
  | { type: 'set-answers'; agentId: string; questionId: string; drafts: AnswerDraft[] }
  | { type: 'restore-instruction'; agentId: string; value: string };

const emptySession: AgentInspectorSession = {
  activeTab: 'Activity',
  instructionDraft: '',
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
    case 'clear-instruction':
      return updateSession(state, action.agentId, { instructionDraft: '' });
    case 'set-answers':
      return updateSession(state, action.agentId, {
        answerDrafts: { ...getInspectorSession(state, action.agentId).answerDrafts, [action.questionId]: action.drafts },
      });
    case 'restore-instruction':
      // Never over something written in the meantime.
      return getInspectorSession(state, action.agentId).instructionDraft
        ? state
        : updateSession(state, action.agentId, { instructionDraft: action.value });
  }
}

