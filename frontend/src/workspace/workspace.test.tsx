import { act, fireEvent, waitFor, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import type { AgentNode, AgentWorkspace } from '../types/canvas';
import { keptWorktree } from './text';
import { useAgentWorkspace } from './useAgentWorkspace';
import { WorkspaceInfo } from './WorkspaceInfo';

const workspace: AgentWorkspace = { mode: 'worktree', path: '/home/me/.agentango/worktrees/shop-1/dev-2', branch: 'agentango/dev', uncommittedChanges: 1, problem: null, canRestore: false };

describe('workspace of an agent', () => {
  it('shows the branch, the folder and the uncommitted changes', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<WorkspaceInfo workspace={workspace} onRestore={vi.fn()} />);
    expect(screen.getByText('agentango/dev')).toBeInTheDocument();
    expect(screen.getByText('…/shop-1/dev-2')).toBeInTheDocument();
    expect(screen.getByText('1 uncommitted change')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy folder path' })); });
    expect(writeText).toHaveBeenCalledWith(workspace.path);
    expect(screen.getByText('Copied')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('says what is wrong with the folder, and when there is none yet', () => {
    const missing = { ...workspace, uncommittedChanges: null, problem: 'The folder is not a worktree.' };
    const { rerender } = render(<WorkspaceInfo workspace={missing} onRestore={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Its folder cannot be usedThe folder is not a worktree.');
    expect(screen.queryByRole('button', { name: 'Restore folder' })).not.toBeInTheDocument();
    rerender(<WorkspaceInfo workspace={{ ...workspace, path: null, branch: null, uncommittedChanges: null }} onRestore={vi.fn()} />);
    expect(screen.getByText(/created with its first task/)).toBeInTheDocument();
  });

  it('restores a missing folder at once, and shows why it could not', async () => {
    const missing = { ...workspace, uncommittedChanges: null, problem: 'The folder of this agent does not exist: /long/path.', canRestore: true };
    let reject: (error: Error) => void = () => undefined;
    const onRestore = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    render(<WorkspaceInfo workspace={missing} onRestore={onRestore} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Folder not foundYour commits are safe in agentango/dev.');
    expect(alert).not.toHaveTextContent('/long/path');
    fireEvent.click(screen.getByRole('button', { name: 'Restore folder' }));
    expect(onRestore).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Restoring…' })).toBeDisabled();
    await act(async () => { reject(new Error('Git failed.')); });
    expect(alert).toHaveTextContent('Git failed.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Restore folder' })).toBeEnabled());
  });

  it('says why a new conversation kept the branch', () => {
    const kept = 'This conversation keeps branch feat/cart because it has uncommitted changes.';
    const { rerender } = render(<WorkspaceInfo workspace={{ ...workspace, branch: 'feat/cart', kept }} onRestore={vi.fn()} />);
    expect(screen.getByText(kept)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    rerender(<WorkspaceInfo workspace={{ ...workspace, kept: null }} onRestore={vi.fn()} />);
    expect(screen.queryByText(kept)).not.toBeInTheDocument();
  });

  it('says what stays after deleting an agent, only when it has its own folder', () => {
    expect(keptWorktree({ name: 'Dev', workspace })).toBe(`The folder and the branch of Dev stay on your computer, with 1 uncommitted change: ${workspace.path}`);
    expect(keptWorktree({ name: 'Dev', workspace: { ...workspace, mode: 'folder' } })).toBeNull();
    expect(keptWorktree({ name: 'Dev', workspace: { ...workspace, path: null } })).toBeNull();
  });

  it('reads it again when the session changes or the window gets the focus, and ignores late answers', async () => {
    const answers: Array<(value: AgentWorkspace) => void> = [];
    const api = { agentWorkspace: vi.fn(() => new Promise<AgentWorkspace>((resolve) => { answers.push(resolve); })) };
    const onChange = vi.fn();
    const agent = (sessionStatus: AgentNode['data']['sessionStatus']): AgentNode => ({ ...fixtureAgents[1], data: { ...fixtureAgents[1].data, sessionStatus } });
    const { rerender } = renderHook(({ node }) => useAgentWorkspace(api, node, onChange), { initialProps: { node: agent('running') } });
    rerender({ node: agent('waiting_for_input') });
    fireEvent.focus(window);
    expect(api.agentWorkspace).toHaveBeenCalledTimes(3);

    await act(async () => { answers[2](workspace); });
    await act(async () => { answers[0]({ ...workspace, branch: 'old' }); answers[1]({ ...workspace, branch: 'old' }); });

    expect(onChange.mock.calls).toEqual([['agent-review', workspace]]);
  });

  it('asks again when the worktree of an agent moved', () => {
    const api = { agentWorkspace: vi.fn(async () => workspace) };
    const onChange = vi.fn();
    const { rerender } = renderHook(({ revision }) => useAgentWorkspace(api, fixtureAgents[1], onChange, revision), { initialProps: { revision: 0 } });
    rerender({ revision: 0 });
    expect(api.agentWorkspace).toHaveBeenCalledTimes(1);
    rerender({ revision: 1 });
    expect(api.agentWorkspace).toHaveBeenCalledTimes(2);
  });
});
