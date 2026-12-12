import { describe, expect, it } from 'vitest';

import type { ProjectBootstrap } from '../api/contracts';
import { nodesFromBootstrap } from './bootstrap';
import type { RuntimeStatus } from './contract';

function bootstrap(status: RuntimeStatus): ProjectBootstrap {
  return {
    project: { id: 'project-1', name: 'Project Alpha', slug: 'project-alpha', status: 'active' },
    repositories: [],
    agents: [{ id: 'agent-1', projectId: 'project-1', repositoryId: null, name: 'Engineer', provider: 'Codex', model: '', reasoningEffort: '', approvalMode: 'ask', definition: 'Build it.', status: 'active' }],
    sessions: [{ id: 'session-1', projectId: 'project-1', agentId: 'agent-1', provider: 'Codex', status, origin: 'live' }],
    approvals: [{ id: 'approval-1', projectId: 'project-1', agentId: 'agent-1', sessionId: 'session-1', title: 'Allow command?', summary: 'Run tests', status: 'pending' }],
    events: [],
    cursor: 900,
  };
}

describe('nodes from the project bootstrap', () => {
  it('shows a pending approval whose event is no longer in the replayed activity', () => {
    const [agent] = nodesFromBootstrap(bootstrap('waiting_for_approval'));

    expect(agent.data.status).toBe('Needs attention');
    expect(agent.data.actions).toEqual([expect.objectContaining({ id: 'approval-1', resolvable: true })]);
  });

  it('ignores approvals left unanswered by a session that ended', () => {
    expect(nodesFromBootstrap(bootstrap('failed'))[0].data.actions).toEqual([]);
  });
});
