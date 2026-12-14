import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AgentangoApi } from '../api/client';
import { fixtureProvider } from '../test/fixtures';
import { Onboarding, repositoryNameFromPath } from './Onboarding';

describe('local onboarding', () => {
  it('persists the first project, repository, agent and session in order', async () => {
    const calls: string[] = [];
    const api = {
      providers: vi.fn(async () => { calls.push('providers'); return [fixtureProvider()]; }),
      createProject: vi.fn(async () => { calls.push('project'); return { id: 'project-1' }; }),
      createRepository: vi.fn(async () => { calls.push('repository'); return { id: 'repository-1' }; }),
      repositoryWorktrees: vi.fn(async () => ({ available: true })),
      createAgent: vi.fn(async () => { calls.push('agent'); return { id: 'agent-1' }; }),
      startSession: vi.fn(async () => { calls.push('session'); return { id: 'session-1' }; }),
    } as unknown as AgentangoApi;
    const onComplete = vi.fn(async () => undefined);
    render(<Onboarding api={api} onComplete={onComplete} />);

    expect(screen.getByPlaceholderText('My Project')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('/Users/name/my-project')).toBeInTheDocument();
    expect(screen.getByText('How this project will appear')).toBeInTheDocument();
    expect(screen.getByText('A short name to identify this agent')).toBeInTheDocument();
    expect(await screen.findByRole('radio', { name: /Claude Code/ })).toBeChecked();

    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Project Alpha' } });
    fireEvent.change(screen.getByLabelText('Project location'), { target: { value: '/tmp/agentango' } });
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Builder' } });
    fireEvent.change(screen.getByLabelText('What should this agent do first?'), { target: { value: 'Inspect the repository' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(calls).toEqual(['providers', 'project', 'repository', 'agent', 'session']);
    expect(api.createAgent).toHaveBeenCalledWith('project-1', expect.objectContaining({ workspaceMode: 'worktree' }));
  });

  it('can be retried with another location after the first task could not start', async () => {
    const api = {
      providers: vi.fn(async () => [fixtureProvider({ id: 'codex', name: 'Codex' })]),
      createProject: vi.fn(async () => ({ id: 'project-1' })),
      createRepository: vi.fn(async (_projectId: string, input: { localPath: string }) => ({ id: input.localPath })),
      repositoryWorktrees: vi.fn(async () => ({ available: false })),
      createAgent: vi.fn(async () => ({ id: 'agent-1' })),
      deleteAgent: vi.fn(async () => undefined),
      startSession: vi.fn().mockRejectedValueOnce(new Error('The codebase folder does not exist.')).mockResolvedValue({ id: 'session-1' }),
    };
    const onComplete = vi.fn(async () => undefined);
    render(<Onboarding api={api as unknown as AgentangoApi} onComplete={onComplete} />);
    expect(await screen.findByRole('radio', { name: /Codex/ })).toBeChecked();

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

  it('creates nothing while no provider is ready, and says why', async () => {
    const api = {
      providers: vi.fn(async () => [fixtureProvider({ authenticated: false, reason: 'Run `claude auth login` in your terminal.' })]),
      createProject: vi.fn(),
    };
    render(<Onboarding api={api as unknown as AgentangoApi} onComplete={vi.fn()} />);
    expect(await screen.findByRole('radio', { name: /Claude Code/ })).toBeDisabled();

    for (const label of ['Project name', 'Project location', 'Agent name', 'What should this agent do first?']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'Alpha' } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('claude auth login');
    expect(api.createProject).not.toHaveBeenCalled();
  });

  it('notices that a provider is ready after signing in, and keeps what was written', async () => {
    const signedOut = fixtureProvider({ authenticated: false, reason: 'Run `claude auth login` in your terminal.' });
    const api = { providers: vi.fn().mockResolvedValueOnce([signedOut]).mockResolvedValue([fixtureProvider()]) };
    render(<Onboarding api={api as unknown as AgentangoApi} onComplete={vi.fn()} />);
    expect(await screen.findByRole('radio', { name: /Claude Code/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Alpha' } });

    fireEvent.focus(window);

    await waitFor(() => expect(screen.getByRole('radio', { name: /Claude Code/ })).toBeChecked());
    expect(screen.getByLabelText('Project name')).toHaveValue('Alpha');
  });

  it('forgets that the provider was not ready once it is', async () => {
    const signedOut = fixtureProvider({ authenticated: false, reason: 'Run `claude auth login` in your terminal.' });
    const api = { providers: vi.fn().mockResolvedValueOnce([signedOut]).mockResolvedValue([fixtureProvider()]) };
    render(<Onboarding api={api as unknown as AgentangoApi} onComplete={vi.fn()} />);
    expect(await screen.findByRole('radio', { name: /Claude Code/ })).toBeDisabled();
    for (const label of ['Project name', 'Project location', 'Agent name', 'What should this agent do first?']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'Alpha' } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('claude auth login');

    fireEvent.focus(window);

    await waitFor(() => expect(screen.getByRole('radio', { name: /Claude Code/ })).toBeChecked());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('forgets the preferences when a check selects another provider', async () => {
    const claude = fixtureProvider({ authenticated: false });
    const codex = fixtureProvider({ id: 'codex', name: 'Codex' });
    const api = { providers: vi.fn().mockResolvedValueOnce([claude, { ...codex, authenticated: false }]).mockResolvedValue([claude, codex]) };
    render(<Onboarding api={api as unknown as AgentangoApi} onComplete={vi.fn()} />);
    expect(await screen.findByRole('radio', { name: /Claude Code/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Approvals/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Auto review/ }));
    expect(screen.getByRole('button', { name: 'Approvals: Auto review' })).toBeInTheDocument();

    fireEvent.focus(window);

    await waitFor(() => expect(screen.getByRole('radio', { name: /Codex/ })).toBeChecked());
    expect(screen.getByRole('button', { name: 'Approvals: Ask every time' })).toBeInTheDocument();
  });

  it('derives the internal repository name from the project location', () => {
    expect(repositoryNameFromPath('/Users/name/Workspace/agentango/')).toBe('agentango');
    expect(repositoryNameFromPath('C:\\Projects\\agentango')).toBe('agentango');
  });
});
