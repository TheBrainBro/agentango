import { describe, expect, it } from 'vitest';

import type { ProjectBootstrap } from '../api/contracts';
import { nodesFromBootstrap } from './bootstrap';
import type { RuntimeStatus } from './contract';
import { applyRuntimeEvent } from './projection';

function bootstrap(status: RuntimeStatus): ProjectBootstrap {
  return {
    project: { id: 'project-1', name: 'Project Alpha', slug: 'project-alpha', status: 'active' },
    repositories: [],
    agents: [{ id: 'agent-1', projectId: 'project-1', repositoryId: null, name: 'Engineer', provider: 'Codex', model: '', reasoningEffort: '', approvalMode: 'ask', workspaceMode: 'folder', baseBranch: '', branch: '', workspacePath: '', definition: 'Build it.', newConversationPerTask: false, status: 'active' }],
    sessions: [{ id: 'session-1', projectId: 'project-1', agentId: 'agent-1', provider: 'Codex', status, origin: 'live' }],
    approvals: [{ id: 'approval-1', projectId: 'project-1', agentId: 'agent-1', sessionId: 'session-1', title: 'Allow command?', summary: 'Run tests', tool: null, status: 'pending' }],
    questions: [],
    events: [],
    coordination: [],
    claims: [],
    relationships: [],
    cursor: 900,
  };
}

describe('nodes from the project bootstrap', () => {
  it('says how many images the task has when it began without text', () => {
    const data = bootstrap('running');
    data.events = [{ schemaVersion: 1, eventId: 'event-1', projectId: 'project-1', agentId: 'agent-1', sessionId: 'session-1', sequence: 1, projectSequence: 1, occurredAt: '2026-12-10T10:00:00Z', origin: 'live', type: 'message.created', role: 'user', content: '', commandId: '1', attachments: [{ id: 'image-1', name: 'image.png', mediaType: 'image/png', size: 3 }] }];

    expect(nodesFromBootstrap(data)[0].data.task).toBe('Image');
  });

  it('shows a pending approval whose event is no longer in the replayed activity', () => {
    const [agent] = nodesFromBootstrap(bootstrap('waiting_for_approval'));

    expect(agent.data.status).toBe('Blocked');
    expect(agent.data.actions).toEqual([expect.objectContaining({ id: 'approval-1', resolvable: true })]);
  });

  it('shows a pending question whose event is no longer in the replayed activity, and keeps its answer', () => {
    const question = { question: 'Which base?', header: 'Base', options: [], multiSelect: false, allowOther: true, isSecret: false };
    const data = bootstrap('waiting_for_approval');
    data.approvals = [];
    data.questions = [{ id: 'question-1', projectId: 'project-1', agentId: 'agent-1', sessionId: 'session-1', questions: [question], status: 'pending' }];
    const agents = nodesFromBootstrap(data);

    expect(agents[0].data.actions).toEqual([expect.objectContaining({ id: 'question-1', kind: 'question', title: 'Which base?' })]);

    const [answered] = applyRuntimeEvent(agents, {
      schemaVersion: 1, eventId: 'event-1', sequence: 1, projectSequence: 901, occurredAt: '2026-12-12T00:00:00Z',
      projectId: 'project-1', agentId: 'agent-1', sessionId: 'session-1', origin: 'live', type: 'question.resolved', questionId: 'question-1', resolution: 'answered', answers: [['develop']],
    });
    expect(answered.data.actions).toEqual([]);
    expect(answered.data.events).toEqual([expect.objectContaining({ question: { questions: [question], status: 'answered', answers: [['develop']], response: undefined } })]);
  });

  it('keeps how full the context is when its event is no longer in the replayed activity', () => {
    const reading = { usedTokens: 50_000, maxTokens: 200_000, percentage: 25 };
    const data = bootstrap('waiting_for_input');
    data.sessions[0].contextUsage = reading;

    expect(nodesFromBootstrap(data)[0].data.contextUsage).toEqual(reading);
    expect(nodesFromBootstrap(bootstrap('waiting_for_input'))[0].data.contextUsage).toBeUndefined();
  });

  it('ignores approvals left unanswered by a session that ended', () => {
    expect(nodesFromBootstrap(bootstrap('failed'))[0].data.actions).toEqual([]);
  });
});
