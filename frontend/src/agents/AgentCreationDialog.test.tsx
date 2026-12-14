import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ApiProvider } from '../api/contracts';
import { fixtureModel, fixtureProvider } from '../test/fixtures';
import { AgentCreationDialog } from './AgentCreationDialog';
import { emptyAgentDraft, type AgentDraft } from './creation';

const claude = fixtureProvider({ configuration: { models: [fixtureModel({ name: 'Default (Opus 5.5)' }), fixtureModel({ id: 'sonnet', name: 'Sonnet 5.5' })] } });
const codex = fixtureProvider({ id: 'codex', name: 'Codex', configuration: { models: [fixtureModel({ name: 'Default (GPT)' })] } });

function renderDialog(initial: Partial<AgentDraft> = {}, providers: ApiProvider[] = [claude, codex], repositories = ['shop']) {
  const handlers = { onCreate: vi.fn(), onCancel: vi.fn(), onAddFolder: vi.fn() };
  function Dialog() {
    const [draft, setDraft] = useState<AgentDraft>({ ...emptyAgentDraft, project: 'Shop', repository: repositories[0] ?? '', ...initial });
    return <AgentCreationDialog draft={draft} projects={[{ name: 'Shop', repositories }]} creationMode="toolbar" providers={providers} onChange={setDraft} {...handlers} />;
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
