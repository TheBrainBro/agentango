import type { XYPosition } from '@xyflow/react';

import type { ApiAgent, ProjectBootstrap } from '../api/contracts';
import type { AgentNode } from '../types/canvas';
import { agentStatusByRuntimeStatus, applyRuntimeEvent, approvalAction, questionAction } from './projection';
import { messageSummary } from './presentation';
import { isSessionEnded } from './session';

export function nodeFromApi(agent: ApiAgent, bootstrap: ProjectBootstrap, position: XYPosition): AgentNode {
  const repository = bootstrap.repositories.find((item) => item.id === agent.repositoryId);
  const session = bootstrap.sessions.find((item) => item.agentId === agent.id);
  const firstTask = session
    ? bootstrap.events.find((event) => event.sessionId === session.id && event.type === 'message.created' && event.role === 'user')
    : undefined;
  return {
    id: agent.id,
    type: 'agent',
    ariaRole: 'button',
    position,
    data: {
      name: agent.name,
      provider: agent.provider as AgentNode['data']['provider'],
      model: agent.model,
      reasoningEffort: agent.reasoningEffort,
      approvalMode: agent.approvalMode,
      project: bootstrap.project.id,
      projectName: bootstrap.project.name,
      repository: repository?.name ?? 'No repository',
      repositoryId: repository?.id ?? null,
      // What the database knows. Git says the rest when the agent opens.
      workspace: {
        mode: agent.workspaceMode,
        path: (agent.workspaceMode === 'worktree' ? agent.workspacePath : repository?.localPath) || null,
        branch: agent.branch || null,
        uncommittedChanges: null,
        problem: null,
        canRestore: false,
      },
      status: session ? agentStatusByRuntimeStatus[session.status] : 'Idle',
      task: firstTask?.type === 'message.created' ? messageSummary(firstTask.content, firstTask.attachments) : agent.definition.split('\n')[0] || 'Ready for a new task',
      definition: agent.definition,
      newConversationPerTask: agent.newConversationPerTask,
      waitForAll: agent.waitForAll ?? false,
      events: [],
      // Events only cover the latest activity of the project, and an approval or a question can be older.
      actions: session && !isSessionEnded(session.status)
        ? [
          ...bootstrap.approvals.filter((approval) => approval.sessionId === session.id).map(approvalAction),
          ...bootstrap.questions.filter((question) => question.sessionId === session.id).map(questionAction),
        ]
        : [],
      origin: session?.origin ?? 'unavailable',
      sessionId: session?.id,
      sessionStatus: session?.status,
      // Its event can be older than the ones that were loaded.
      contextUsage: session?.contextUsage ?? undefined,
    },
  };
}

export function nodesFromBootstrap(bootstrap: ProjectBootstrap): AgentNode[] {
  const columns = 3;
  const base = bootstrap.agents.map((agent, index) => nodeFromApi(agent, bootstrap, {
    x: 180 + (index % columns) * 340,
    y: 180 + Math.floor(index / columns) * 260,
  }));
  return bootstrap.events.reduce(applyRuntimeEvent, base);
}
