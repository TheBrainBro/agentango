import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AgentangoApi } from '../api/client';
import { Onboarding, repositoryNameFromPath } from './Onboarding';

describe('local onboarding', () => {
  it('persists the first project, repository, agent and session in order', async () => {
    const calls: string[] = [];
    const api = {
      providers: vi.fn(async () => { calls.push('providers'); return [{ id: 'claude-code', name: 'Claude Code', available: true, authenticated: true, configuration: { models: [{ id: '', name: 'Provider default' }], reasoningEfforts: [''], approvalModes: ['ask', 'auto_review'] } }]; }),
      createProject: vi.fn(async () => { calls.push('project'); return { id: 'project-1' }; }),
      createRepository: vi.fn(async () => { calls.push('repository'); return { id: 'repository-1' }; }),
      createAgent: vi.fn(async () => { calls.push('agent'); return { id: 'agent-1' }; }),
      startSession: vi.fn(async () => { calls.push('session'); return { id: 'session-1' }; }),
    } as unknown as AgentangoApi;
    const onComplete = vi.fn(async () => undefined);
    render(<Onboarding api={api} onComplete={onComplete} />);

    expect(screen.getByPlaceholderText('My Project')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('/Users/name/my-project')).toBeInTheDocument();
    expect(screen.getByText('How this project will appear')).toBeInTheDocument();
    expect(screen.getByText('A short name to identify this agent')).toBeInTheDocument();
    expect(await screen.findByLabelText('Agent provider')).toHaveValue('Claude Code');

    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Project Alpha' } });
    fireEvent.change(screen.getByLabelText('Project location'), { target: { value: '/tmp/agentango' } });
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Builder' } });
    fireEvent.change(screen.getByLabelText('What should this agent do first?'), { target: { value: 'Inspect the repository' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(calls).toEqual(['providers', 'project', 'repository', 'agent', 'session']);
  });

  it('can be retried with another location after the first task could not start', async () => {
    const api = {
      providers: vi.fn(async () => [{ id: 'codex', name: 'Codex', available: true, authenticated: true, configuration: { models: [], reasoningEfforts: [], approvalModes: ['ask'] } }]),
      createProject: vi.fn(async () => ({ id: 'project-1' })),
      createRepository: vi.fn(async (_projectId: string, input: { localPath: string }) => ({ id: input.localPath })),
      createAgent: vi.fn(async () => ({ id: 'agent-1' })),
      deleteAgent: vi.fn(async () => undefined),
      startSession: vi.fn().mockRejectedValueOnce(new Error('The codebase folder does not exist.')).mockResolvedValue({ id: 'session-1' }),
    };
    const onComplete = vi.fn(async () => undefined);
    render(<Onboarding api={api as unknown as AgentangoApi} onComplete={onComplete} />);
    await waitFor(() => expect(screen.getByLabelText('Agent provider')).toHaveValue('Codex'));

    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Alpha' } });
    fireEvent.change(screen.getByLabelText('Project location'), { target: { value: '/wrong/app' } });
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Builder' } });
    fireEvent.change(screen.getByLabelText('What should this agent do first?'), { target: { value: 'Inspect' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('does not exist');

    fireEvent.change(screen.getByLabelText('Project location'), { target: { value: '/right/app' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(api.createProject).toHaveBeenCalledOnce();
    expect(api.deleteAgent).toHaveBeenCalledWith('project-1', 'agent-1');
    expect(api.createRepository.mock.calls.map(([, input]) => input)).toEqual([
      { name: 'app', localPath: '/wrong/app' },
      { name: 'app-2', localPath: '/right/app' },
    ]);
  });

  it('derives the internal repository name from the project location', () => {
    expect(repositoryNameFromPath('/Users/name/Workspace/agentango/')).toBe('agentango');
    expect(repositoryNameFromPath('C:\\Projects\\agentango')).toBe('agentango');
  });
});
