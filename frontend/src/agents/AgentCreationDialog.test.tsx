import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApiProvider, ApprovalMode, RepositoryWorktrees } from '../api/contracts';
import { fixtureModel, fixtureProvider } from '../test/fixtures';
import { AgentCreationDialog } from './AgentCreationDialog';
import { emptyAgentDraft, type AgentDraft } from './creation';

const claude = fixtureProvider({ configuration: { models: [fixtureModel({ name: 'Default (Opus 5.5)' }), fixtureModel({ id: 'sonnet', name: 'Sonnet 5.5' })] } });
const codex = fixtureProvider({ id: 'codex', name: 'Codex', configuration: { models: [fixtureModel({ name: 'Default (GPT)' })] } });

const worktrees: RepositoryWorktrees = { available: true, reason: null, currentBranch: 'develop', branches: ['develop', 'main', 'org/main'], uncommittedChanges: 0 };

type Workspace = { worktrees?: RepositoryWorktrees | null; sharedWith?: string[]; error?: string; creationMode?: 'toolbar' | 'canvas' | 'connection'; connectedFrom?: string; defaultApprovals?: ApprovalMode };

function renderDialog(initial: Partial<AgentDraft> = {}, providers: ApiProvider[] = [claude, codex], repositories = ['shop'], workspace: Workspace = {}) {
  const handlers = { onCreate: vi.fn(), onCancel: vi.fn(), onAddFolder: vi.fn() };
  function Dialog() {
    const [draft, setDraft] = useState<AgentDraft>({ ...emptyAgentDraft, project: 'Shop', repository: repositories[0] ?? '', ...initial });
    return <AgentCreationDialog draft={draft} projects={[{ name: 'Shop', repositories }]} creationMode="toolbar" providers={providers} defaultApprovals="ask" worktrees={worktrees} sharedWith={[]} error={null} submitting={false} {...workspace} onChange={setDraft} {...handlers} />;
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

  it('says that an agent without a first task stays idle, and that one with it starts working', () => {
    const { onCreate } = renderDialog({ name: 'Reviewer' });
    const task = screen.getByLabelText('First task (optional)');
    expect(task).toHaveAccessibleDescription('Leave it empty and the agent stays idle until you write to it or another agent sends it work.');
    fireEvent.change(task, { target: { value: 'Review the issues' } });
    expect(task).toHaveAccessibleDescription('The agent starts working on this as soon as it is created.');
    fireEvent.change(task, { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create agent' }));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Reviewer', instruction: '  ' }));
  });

  it('keeps an agent connected from another one in its project, and says who will send it work', () => {
    renderDialog({ name: 'Reviewer' }, undefined, undefined, { creationMode: 'connection', connectedFrom: 'Developer' });
    expect(screen.getByText('Connected from Developer')).toBeInTheDocument();
    expect(screen.getByLabelText('Project')).toBeDisabled();
    expect(screen.getByLabelText('First task (optional)')).toHaveAccessibleDescription('Leave it empty and the agent stays idle until Developer sends it work, or you write to it.');
  });

  it('creates the agent with what was chosen next to its task', () => {
    const { onCreate } = renderDialog({ name: 'Dev' });
    const task = screen.getByLabelText('First task (optional)');
    expect(task).toHaveFocus();
    fireEvent.change(task, { target: { value: 'Review the issues' } });
    fireEvent.click(screen.getByRole('button', { name: 'Model: Default (Opus 5.5)' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Sonnet 5.5' }));
    fireEvent.keyDown(task, { key: 'Enter', metaKey: true });
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Dev', provider: 'Claude Code', model: 'sonnet', instruction: 'Review the issues' }));
  });

  it('starts with the default approvals after a change of provider, if its model has them', () => {
    const asksOnly = fixtureProvider({ id: 'codex', name: 'Codex', configuration: { models: [fixtureModel({ approvalModes: ['ask'] })] } });
    renderDialog({ approvalMode: 'auto_review' }, [claude, asksOnly], undefined, { defaultApprovals: 'auto_review' });
    fireEvent.click(screen.getByRole('radio', { name: /Codex/ }));
    expect(screen.getByRole('button', { name: 'Approvals: Ask every time' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Claude Code/ }));
    expect(screen.getByRole('button', { name: 'Approvals: Auto review' })).toBeInTheDocument();
  });

  describe('with images', () => {
    const png = (name = 'screen.png') => new File(['png'], name, { type: 'image/png' });

    beforeEach(() => {
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('attaches chosen, pasted and dropped images, and creates the agent with them', async () => {
      const { onCreate } = renderDialog({ name: 'Dev' });
      const task = screen.getByLabelText('First task (optional)');
      const chosen = png('chosen.png');
      const pasted = png('pasted.png');
      const dropped = png('dropped.png');

      fireEvent.change(document.querySelector<HTMLInputElement>('input[type=file]')!, { target: { files: [chosen] } });
      fireEvent.paste(task, { clipboardData: { files: [pasted] } });
      fireEvent.drop(task.closest('.task-box')!, { dataTransfer: { files: [dropped], types: ['Files'] } });

      await waitFor(() => expect(screen.getAllByRole('img').map((image) => image.getAttribute('alt'))).toEqual(['chosen.png', 'pasted.png', 'dropped.png']));
      fireEvent.click(screen.getByRole('button', { name: 'Create and start' }));
      expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ instruction: '', attachments: [chosen, pasted, dropped] }));
    });

    it('removes an image, and says why a file cannot go', async () => {
      const { onCreate } = renderDialog({ name: 'Dev' });
      const kept = png('kept.png');
      const tooMany = Array.from({ length: 11 }, (_, index) => png(`${index}.png`));

      fireEvent.change(document.querySelector<HTMLInputElement>('input[type=file]')!, { target: { files: [png('removed.png'), kept, new File([new Uint8Array([0, 1, 2])], 'tool.bin')] } });
      expect(await screen.findByRole('alert')).toHaveTextContent('tool.bin is not an image, a PDF or a text file.');
      fireEvent.click(screen.getByRole('button', { name: 'Remove removed.png' }));
      fireEvent.click(screen.getByRole('button', { name: 'Create and start' }));
      expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ attachments: [kept] }));

      fireEvent.change(document.querySelector<HTMLInputElement>('input[type=file]')!, { target: { files: tooMany } });
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A message can have up to 10 files.'));
      await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(10));
    });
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
    fireEvent.click(screen.getByRole('button', { name: 'Create and start' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a provider that is ready.');
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('gives the agent its own branch, from the one in the folder or another', () => {
    const { onCreate } = renderDialog({ name: 'Dev', instruction: 'Go' }, undefined, undefined, { worktrees: { ...worktrees, uncommittedChanges: 2 } });
    expect(screen.getByRole('checkbox', { name: /Own branch and folder/ })).toBeChecked();
    expect(screen.getByLabelText('Start from')).toHaveValue('develop');
    expect(screen.getByText(/2 uncommitted changes, which the agent will not see/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'org/main' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and start' }));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ ownWorktree: true, baseBranch: 'org/main' }));
  });

  it('creates an agent that starts a new conversation for each task', () => {
    const { onCreate } = renderDialog({ name: 'Reviewer', instruction: 'Review' });
    const toggle = screen.getByRole('checkbox', { name: /new conversation for each task/i });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Create and start' }));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ newConversationPerTask: true }));
  });

  it('does not create a second agent in the project folder', () => {
    renderDialog({}, undefined, undefined, { sharedWith: ['Ana', 'Leo'] });
    expect(screen.queryByText(/Only one agent can work there/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Create/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Own branch and folder/ }));
    expect(screen.getByText(/Ana, Leo already work in this folder. Only one agent can work there/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Start from')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Create/ })).toBeDisabled();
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
