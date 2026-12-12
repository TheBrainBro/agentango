import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AgentangoApi } from '../api/client';
import { Onboarding } from './Onboarding';

describe('local onboarding', () => {
  it('persists the first project, repository, agent and session in order', async () => {
    const calls: string[] = [];
    const api = {
      createProject: vi.fn(async () => { calls.push('project'); return { id: 'project-1' }; }),
      createRepository: vi.fn(async () => { calls.push('repository'); return { id: 'repository-1' }; }),
      createAgent: vi.fn(async () => { calls.push('agent'); return { id: 'agent-1' }; }),
      startSession: vi.fn(async () => { calls.push('session'); return { id: 'session-1' }; }),
    } as unknown as AgentangoApi;
    const onComplete = vi.fn(async () => undefined);
    render(<Onboarding api={api} onComplete={onComplete} />);

    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Project Alpha' } });
    fireEvent.change(screen.getByLabelText('Repository name'), { target: { value: 'agentango' } });
    fireEvent.change(screen.getByLabelText('Absolute repository path'), { target: { value: '/tmp/agentango' } });
    fireEvent.change(screen.getByLabelText('First agent name'), { target: { value: 'Builder' } });
    fireEvent.change(screen.getByLabelText('Initial instruction'), { target: { value: 'Inspect the repository' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(calls).toEqual(['project', 'repository', 'agent', 'session']);
  });
});
