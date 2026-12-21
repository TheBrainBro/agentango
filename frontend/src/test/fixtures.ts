import type { ApiProvider, ModelOption } from '../api/contracts';
import type { CommandsApi } from '../conversation/AgentConversation';
import type { HistoryApi } from '../history/ConversationHistory';
import type { ChangesApi } from '../inspector/ChangesTab';
import type { PromotionsApi } from '../inspector/PromotionsPanel';
import type { AgentEdge, AgentNode } from '../types/canvas';
import type { CoordinationItem } from '../types/coordination';

export const fixtureAgentApi: HistoryApi & CommandsApi & ChangesApi & PromotionsApi = {
  agentCommands: async () => [],
  conversations: async () => [],
  sessionEvents: async () => [],
  agentGitHub: async () => ({ repository: null, branch: null, pullRequest: null, checks: null, problem: { code: 'no_remote', message: 'This codebase has no remote on GitHub.' }, checkedAt: '2026-12-16T10:00:00Z' }),
  agentChanges: async () => ({ base: null, files: [], truncated: false, problem: 'The agent has not started to work yet.' }),
  agentFileDiff: async (_projectId, _agentId, path) => ({ path, patch: '', truncated: false, binary: false }),
  agentPromotions: async () => ({ repositoryId: null, repository: null, transitions: [], problem: { code: 'no_environments', message: 'This project has no environments yet.' }, checkedAt: '2026-12-16T10:00:00Z' }),
  requestPromotion: async () => { throw new Error('Not in the fixtures.'); },
  decidePromotion: async () => { throw new Error('Not in the fixtures.'); },
  openPromotion: async () => { throw new Error('Not in the fixtures.'); },
};

export function fixtureModel(model: Partial<ModelOption> = {}): ModelOption {
  return { id: '', name: 'Default', description: '', reasoningEfforts: [{ id: 'high', description: '' }], approvalModes: ['ask', 'auto_review'], older: false, ...model };
}

export function fixtureProvider(provider: Partial<ApiProvider> = {}): ApiProvider {
  return { id: 'claude-code', name: 'Claude Code', available: true, authenticated: true, version: '2.1.346 (Claude Code)', reason: null, capabilities: {}, configuration: { models: [fixtureModel()] }, ...provider };
}

export const fixtureAgents: AgentNode[] = [
  {
    id: 'agent-campaign',
    type: 'agent',
    ariaRole: 'button',
    position: { x: 180, y: 180 },
    data: {
      name: 'Campaign engineer',
      provider: 'Claude Code',
      project: 'Project Alpha',
      repository: 'campaign-service',
      status: 'Working',
      task: 'Implement campaign engine',
      definition: 'Implement the campaign engine.',
      events: [{ id: 'session-initialized', type: 'activity', content: 'Session initialized' }, { id: 'plan-approved', type: 'activity', content: 'Plan approved' }, { id: 'running-tests', type: 'activity', content: 'Running tests' }],
      origin: 'simulated',
      actions: [
        {
          id: 'review-campaign-engine',
          kind: 'review',
          title: 'Campaign engine is ready for review',
          summary: 'Review the implementation and test coverage before handoff.',
          age: '12 min ago',
        },
      ],
    },
  },
  {
    id: 'agent-review',
    type: 'agent',
    ariaRole: 'button',
    position: { x: 520, y: 250 },
    data: {
      name: 'Independent reviewer',
      provider: 'Codex',
      project: 'Project Alpha',
      repository: 'campaign-service',
      status: 'Idle',
      task: 'Review implementation',
      definition: 'Review implementation and tests.',
      events: [{ id: 'review-requested', type: 'activity', content: 'Review requested' }],
      origin: 'simulated',
    },
  },
  {
    id: 'agent-frontend',
    type: 'agent',
    ariaRole: 'button',
    position: { x: 250, y: 470 },
    data: {
      name: 'Frontend bridge',
      provider: 'Claude Code',
      project: 'Project Alpha',
      repository: 'customer-console',
      status: 'Blocked',
      task: 'Prepare API handoff',
      definition: 'Prepare the API handoff.',
      events: [{ id: 'decision-requested', type: 'activity', content: 'Decision requested' }],
      origin: 'simulated',
      actions: [
        {
          id: 'decide-api-shape',
          kind: 'decision',
          title: 'Choose the API response shape',
          summary: 'The frontend handoff is waiting for a pagination decision.',
          age: '4 min ago',
        },
        {
          id: 'approve-handoff',
          kind: 'approval',
          title: 'Approve the frontend handoff',
          summary: 'Confirm that the example payload is safe to share with the UI agent.',
          age: '2 min ago',
        },
      ],
    },
  },
  {
    id: 'agent-docs',
    type: 'agent',
    ariaRole: 'button',
    position: { x: 980, y: 210 },
    data: {
      name: 'Documentation',
      provider: 'Codex',
      project: 'Project Beta',
      repository: 'developer-portal',
      status: 'Idle',
      task: 'Update developer guide',
      definition: 'Maintain developer documentation.',
      events: [{ id: 'session-initialized', type: 'activity', content: 'Session initialized' }],
      origin: 'simulated',
      actions: [
        {
          id: 'docs-blocked',
          kind: 'blocker',
          title: 'Documentation source is unavailable',
          summary: 'Select a source document before the guide can be updated.',
          age: '1 hr ago',
        },
      ],
    },
  },
];

export const fixtureItem: CoordinationItem = {
  id: 'item-1',
  projectId: 'Project Alpha',
  kind: 'handoff',
  senderId: 'agent-campaign',
  recipientId: 'agent-review',
  requestedBy: 'agent',
  content: 'The API is ready. Build the page.',
  artifacts: [{ kind: 'branch', title: 'Branch', reference: 'feat/orders' }],
  uncommittedChanges: 2,
  senderRequest: '',
  senderResponse: '',
  relationshipId: null,
  chainId: null,
  status: 'requested',
  note: '',
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
};

export const fixtureEdges: AgentEdge[] = [
  {
    id: 'edge-review',
    type: 'relationship',
    source: 'agent-campaign',
    target: 'agent-review',
    label: 'Review',
    animated: true,
    data: {
      kind: 'review',
      summary: 'Review the campaign engine implementation and test coverage.',
      artifacts: ['campaign-engine.diff', 'test-results.txt'],
      createdAt: '2026-12-11T10:15:00.000Z',
    },
  },
  {
    id: 'edge-handoff',
    type: 'relationship',
    source: 'agent-campaign',
    target: 'agent-frontend',
    label: 'Handoff',
    animated: true,
    data: {
      kind: 'handoff',
      summary: 'Prepare the API contract for frontend integration.',
      artifacts: ['api-contract.md'],
      createdAt: '2026-12-11T10:20:00.000Z',
    },
  },
];

