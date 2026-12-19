import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { WorktreeRemoval } from '../api/contracts';
import { fixtureAgents } from '../test/fixtures';
import type { AgentWorkspace } from '../types/canvas';
import { DeleteAgentDialog } from './DeleteAgentDialog';

const workspace: AgentWorkspace = { mode: 'worktree', path: '/worktrees/dev', branch: 'agentango/dev', uncommittedChanges: 0, problem: null, canRestore: false };
const clean: WorktreeRemoval = { available: true, reason: null, ignoredFiles: [], keptBranches: [] };

function renderDialog(removal: WorktreeRemoval, mode: AgentWorkspace['mode'] = 'worktree', onDelete = vi.fn((_deleteWorktree: boolean) => undefined), canRestore = false) {
  const api = { worktreeRemoval: vi.fn(async () => removal) };
  const agent = { ...fixtureAgents[1], data: { ...fixtureAgents[1].data, name: 'Dev', workspace: { ...workspace, mode, canRestore } } };
  render(<DeleteAgentDialog agent={agent} api={api} onCancel={vi.fn()} onDelete={onDelete} />);
  return { api, onDelete };
}

const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Delete agent' }));

describe('deleting an agent', () => {
  it('keeps its folder unless the user chooses to delete it', async () => {
    const { onDelete } = renderDialog(clean);
    expect(await screen.findByText(/stay on your computer unless you choose this/)).toBeInTheDocument();
    confirm();
    expect(onDelete).toHaveBeenCalledWith(false);
  });

  it('says what goes with the folder and which branches stay', async () => {
    const ignoredFiles = ['.env', 'node_modules/', ...Array.from({ length: 8 }, (_, index) => `file-${index}`)];
    const { onDelete } = renderDialog({ ...clean, ignoredFiles, keptBranches: ['feat/cart'] });
    expect(await screen.findByText(/\.env, node_modules\/, .* and 2 more/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Also delete its folder/ }));
    expect(screen.getByText(/feat\/cart stays in your repository/)).toBeInTheDocument();
    confirm();
    expect(onDelete).toHaveBeenCalledWith(true);
  });

  it('does not offer to delete a folder with work that is not committed', async () => {
    renderDialog({ ...clean, available: false, reason: 'It has changes that are not committed.' });
    expect(await screen.findByText(/Nothing is deleted from your computer. It has changes that are not committed/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeDisabled();
  });

  it('does not offer to delete a folder that is already gone', () => {
    const { api, onDelete } = renderDialog({ ...clean, available: false }, 'worktree', undefined, true);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText(/Its folder is already gone/)).toHaveTextContent('Branch agentango/dev stays in your repository.');
    expect(api.worktreeRemoval).not.toHaveBeenCalled();
    confirm();
    expect(onDelete).toHaveBeenCalledWith(false);
  });

  it('does not mention a folder when the agent works in the one of the project', () => {
    const { api } = renderDialog(clean, 'folder');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(api.worktreeRemoval).not.toHaveBeenCalled();
  });

  it('deletes at once, without waiting for the backend', () => {
    const { onDelete } = renderDialog(clean, 'folder');
    confirm();
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.queryByText(/Deleting/)).not.toBeInTheDocument();
  });
});
