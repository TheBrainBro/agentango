import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ApiProvider, RepositoryWorktrees } from '../api/contracts';
import { fixtureModel, fixtureProvider } from '../test/fixtures';
import { AgentCreationDialog } from './AgentCreationDialog';
import { emptyAgentDraft, type AgentDraft } from './creation';

const claude = fixtureProvider({ configuration: { models: [fixtureModel({ name: 'Default (Opus 5.5)' }), fixtureModel({ id: 'sonnet', name: 'Sonnet 5.5' })] } });
const codex = fixtureProvider({ id: 'codex', name: 'Codex', configuration: { models: [fixtureModel({ name: 'Default (GPT)' })] } });

const worktrees: RepositoryWorktrees = { available: true, reason: null, currentBranch: 'develop', branches: ['develop', 'main', 'org/main'], uncommittedChanges: 0 };

type Workspace = { worktrees?: RepositoryWorktrees | null; sharedWith?: string[]; error?: string };

function renderDialog(initial: Partial<AgentDraft> = {}, providers: ApiProvider[] = [claude, codex], repositories = ['shop'], workspace: Workspace = {}) {
  const handlers = { onCreate: vi.fn(), onCancel: vi.fn(), onAddFolder: vi.fn() };
  function Dialog() {
    const [draft, setDraft] = useState<AgentDraft>({ ...emptyAgentDraft, project: 'Shop', repository: repositories[0] ?? '', ...initial });
    return <AgentCreationDialog draft={draft} projects={[{ name: 'Shop', repositories }]} creationMode="toolbar" providers={providers} worktrees={worktrees} sharedWith={[]} error={null} submitting={false} {...workspace} onChange={setDraft} {...handlers} />;
  }
  render(<Dialog />);
  return handlers;
}

describe('agent creation', () => {
  it('offers to add the folder that a project does not have', () => {
    const { onAddFolder } = renderDialog({}, [claude], []);
    expect(screen.getByRole('alert')).toHaveTextContent('This project has no folder');
    fireEvent.click(screen.getByRole('button', { name: 'Add folder' }));
    expect(onAddFolder).toHaveBeenCalledOnce();
  });

  it('creates the agent with what was chosen next to its task', () => {
    const { onCreate } = renderDialog({ name: 'Dev' });
    const task = screen.getByLabelText('What should this agent do first?');
    expect(task).toHaveFocus();
    fireEvent.change(task, { target: { value: 'Review the issues' } });
    fireEvent.click(screen.getByRole('button', { name: 'Model: Default (Opus 5.5)' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Sonnet 5.5' }));
    fireEvent.keyDown(task, { key: 'Enter', metaKey: true });
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Dev', provider: 'Claude Code', model: 'sonnet', instruction: 'Review the issues' }));
  });

  it('forgets the model of one provider when another one is chosen', () => {
    renderDialog({ model: 'sonnet', reasoningEffort: 'high' });
    fireEvent.click(screen.getByRole('radio', { name: /Codex/ }));
    expect(screen.getByRole('button', { name: 'Model: Default (GPT)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reasoning effort: Default effort' })).toBeInTheDocument();
  });

  it('does not create an agent with a provider that is not ready, and says why', () => {
    const { onCreate } = renderDialog({ name: 'Dev', instruction: 'Go' }, [fixtureProvider({ available: false, reason: 'Claude Code is not installed.' })]);
    expect(screen.getByRole('radio')).toBeDisabled();
    expect(screen.getByText('Claude Code is not installed.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create agent' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a provider that is ready.');
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('gives the agent its own branch, from the one in the folder or another', () => {
    const { onCreate } = renderDialog({ name: 'Dev', instruction: 'Go' }, undefined, undefined, { worktrees: { ...worktrees, uncommittedChanges: 2 } });
    expect(screen.getByRole('checkbox', { name: /Own branch and folder/ })).toBeChecked();
    expect(screen.getByLabelText('Start from')).toHaveValue('develop');
    expect(screen.getByText(/2 uncommitted changes, which the agent will not see/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'org/main' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create agent' }));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ ownWorktree: true, baseBranch: 'org/main' }));
  });

  it('warns about the agents that already work in the project folder', () => {
    renderDialog({}, undefined, undefined, { sharedWith: ['Ana', 'Leo'] });
    expect(screen.queryByText(/can overwrite each other/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Own branch and folder/ }));
    expect(screen.getByText(/Ana, Leo already work in this folder/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Start from')).not.toBeInTheDocument();
  });

  it('says why a folder cannot have worktrees', () => {
    renderDialog({}, undefined, undefined, { worktrees: { available: false, reason: 'This folder is not a Git repository.', currentBranch: null, branches: [], uncommittedChanges: null } });
    const own = screen.getByRole('checkbox', { name: /Own branch and folder/ });
    expect(own).toBeDisabled();
    expect(own).not.toBeChecked();
    expect(own).toHaveAccessibleDescription('This folder is not a Git repository. The agent will work directly in the project folder.');
  });

  it('shows why the agent could not be created', () => {
    renderDialog({}, undefined, undefined, { error: 'The branch gone does not exist.' });
    expect(screen.getByRole('alert')).toHaveTextContent('The branch gone does not exist.');
  });

  it('closes an open menu with Escape, and not the whole dialog', () => {
    const { onCancel } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /^Model/ }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
