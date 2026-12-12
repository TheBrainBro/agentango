import type { AgentNode } from '../types/canvas';

export const inspectorTabs = ['Activity', 'Environments', 'Handoff'] as const;
export type InspectorTab = (typeof inspectorTabs)[number];

export type AgentInspectorSession = {
  activeTab: InspectorTab;
  instructionDraft: string;
  handoffTarget: string;
  handoffDraft: string;
};

export type InspectorState = {
  docked: boolean;
  sessions: Record<string, AgentInspectorSession>;
};

export type InspectorAction =
  | { type: 'set-docked'; docked: boolean }
  | { type: 'set-tab'; agentId: string; tab: InspectorTab }
  | { type: 'set-instruction'; agentId: string; value: string }
  | { type: 'set-handoff-target'; agentId: string; value: string }
  | { type: 'set-handoff-draft'; agentId: string; value: string }
  | { type: 'clear-instruction'; agentId: string }
  | { type: 'clear-handoff'; agentId: string };

const emptySession: AgentInspectorSession = {
  activeTab: 'Activity',
  instructionDraft: '',
  handoffTarget: '',
  handoffDraft: '',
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
    case 'set-handoff-target':
      return updateSession(state, action.agentId, { handoffTarget: action.value });
    case 'set-handoff-draft':
      return updateSession(state, action.agentId, { handoffDraft: action.value });
    case 'clear-instruction':
      return updateSession(state, action.agentId, { instructionDraft: '' });
    case 'clear-handoff':
      return updateSession(state, action.agentId, {
        handoffTarget: '',
        handoffDraft: '',
      });
  }
}

export function getEligibleHandoffAgents(
  agents: AgentNode[],
  source: AgentNode,
): AgentNode[] {
  return agents.filter(
    (candidate) =>
      candidate.id !== source.id && candidate.data.project === source.data.project,
  );
}

