import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import type { AgentNode as AgentNodeType } from '../types/canvas';
import { AgentNode } from './AgentNode';
import { buildProjectGroups, type ProjectGroupNode as ProjectGroupNodeType } from './layout';
import { ProjectGroupNode } from './ProjectGroupNode';

function renderCanvasNodes(agents: AgentNodeType[]) {
  const [group] = buildProjectGroups(agents);
  render(
    <ReactFlowProvider>
      <ProjectGroupNode {...(group as unknown as NodeProps<ProjectGroupNodeType>)} />
      {agents.map((agent) => <AgentNode key={agent.id} {...(agent as unknown as NodeProps<AgentNodeType>)} />)}
    </ReactFlowProvider>,
  );
}

describe('Attention on the canvas', () => {
  it('marks the project and only the agents that need attention, without text', () => {
    renderCanvasNodes(fixtureAgents.filter((agent) => agent.data.project === 'Project Alpha'));

    expect(screen.getByRole('region', { name: 'Project Alpha, needs attention' })).toHaveClass('needs-attention');
    expect(screen.getByRole('article', { name: /^Frontend bridge/ })).toHaveClass('needs-attention');
    expect(screen.getByRole('article', { name: /^Campaign engineer/ })).not.toHaveClass('needs-attention');
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
    expect(screen.getByText('Working')).toBeInTheDocument();
  });

  it('leaves a project without pending work unmarked', () => {
    renderCanvasNodes(fixtureAgents.filter((agent) => agent.data.project === 'Project Beta'));

    expect(screen.getByRole('region', { name: 'Project Beta' })).not.toHaveClass('needs-attention');
  });
});
