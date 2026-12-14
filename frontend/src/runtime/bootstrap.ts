import type { XYPosition } from '@xyflow/react';

import type { ApiAgent, ProjectBootstrap } from '../api/contracts';
import type { AgentNode } from '../types/canvas';
import { agentStatusByRuntimeStatus, applyRuntimeEvent, approvalAction, questionAction } from './projection';
import { isSessionEnded } from './session';

export function nodeFromApi(agent: ApiAgent, bootstrap: ProjectBootstrap, position: XYPosition): AgentNode {
  const repository = bootstrap.repositories.find((item) => item.id === agent.repositoryId);
  // Newest first. A reopened conversation can be older than one that ended.
  const sessions = bootstrap.sessions.filter((item) => item.agentId === agent.id);
  const session = sessions.find((item) => !isSessionEnded(item.status)) ?? sessions[0];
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
      task: firstTask?.type === 'message.created' ? firstTask.content : agent.definition.split('\n')[0] || 'Ready for a new task',
      definition: agent.definition,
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
    },
  };
}

export function nodesFromBootstrap(bootstrap: ProjectBootstrap): AgentNode[] {
  const columns = 3;
  const base = bootstrap.agents.map((agent, index) => nodeFromApi(agent, bootstrap, {
    x: 180 + (index % columns) * 340,
    y: 180 + Math.floor(index / columns) * 260,
  }));
  return bootstrap.events.reduce(applyRuntimeEvent, base).map((agent, index) => {
    // The replay can end in an older session when the newest one has no events yet.
    const { status, origin, sessionId, sessionStatus } = base[index].data;
    return { ...agent, data: { ...agent.data, status, origin, sessionId, sessionStatus } };
  });
}
