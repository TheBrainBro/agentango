import type { AgentEdge, AgentNode } from '../types/canvas';

export const demoAgents: AgentNode[] = [
  {
    id: 'agent-campaign',
    type: 'agent',
    ariaRole: 'button',
    position: { x: 180, y: 180 },
    data: {
      name: 'Campaign engineer',
      provider: 'Claude',
      project: 'Project Alpha',
      repository: 'campaign-service',
      status: 'Working',
      task: 'Implement campaign engine',
      issue: 42,
      definition: 'Implement the campaign engine.',
      events: ['Session initialized', 'Plan approved', 'Running tests'],
      actions: [
        {
          id: 'review-campaign-engine',
          kind: 'review',
          title: 'Campaign engine is ready for review',
          summary: 'Review the implementation and test coverage before handoff.',
          age: '12 min ago',
        },
      ],
      changes: {
        files: 4,
        additions: 126,
        deletions: 18,
        diff: [
          '+ Add campaign scheduling rules',
          '+ Cover retry and cancellation paths',
          '- Remove the provisional scheduler stub',
        ],
      },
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
      status: 'Waiting',
      task: 'Review implementation',
      issue: 42,
      definition: 'Review implementation and tests.',
      events: ['Review requested'],
      changes: {
        files: 2,
        additions: 34,
        deletions: 6,
        diff: ['+ Add independent review notes', '+ Record test gaps'],
      },
    },
  },
  {
    id: 'agent-frontend',
    type: 'agent',
    ariaRole: 'button',
    position: { x: 250, y: 470 },
    data: {
      name: 'Frontend bridge',
      provider: 'Claude',
      project: 'Project Alpha',
      repository: 'customer-console',
      status: 'Needs attention',
      task: 'Prepare API handoff',
      issue: 17,
      definition: 'Prepare the API handoff.',
      events: ['Decision requested'],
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
      changes: {
        files: 3,
        additions: 71,
        deletions: 9,
        diff: ['+ Document paginated response', '+ Add typed handoff example'],
      },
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
      events: ['Session initialized'],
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

export const demoEdges: AgentEdge[] = [
  {
    id: 'edge-review',
    source: 'agent-campaign',
    target: 'agent-review',
    label: 'Review',
    animated: true,
  },
  {
    id: 'edge-handoff',
    source: 'agent-campaign',
    target: 'agent-frontend',
    label: 'Handoff',
    animated: true,
  },
];

