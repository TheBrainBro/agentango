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

