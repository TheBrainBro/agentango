import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import type { KnowledgeDraft, KnowledgeEntry } from '../api/contracts';
import { KnowledgeDialog } from './KnowledgeDialog';
import type { KnowledgeApi } from './useKnowledge';

const now = new Date().toISOString();

function entry(fields: Partial<KnowledgeEntry> = {}): KnowledgeEntry {
  return {
    id: 'e-1',
    projectId: 'p',
    kind: 'pitfall',
    title: 'SQLite has one writer',
    content: 'Never wait for a process inside a transaction.',
    createdBy: { kind: 'agent', agentId: 'a-1', name: 'Backend' },
    updatedBy: { kind: 'agent', agentId: 'a-1', name: 'Backend' },
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}

function makeApi(entries: KnowledgeEntry[] = [entry()]) {
  return {
    knowledge: vi.fn().mockResolvedValue(entries),
    createKnowledge: vi.fn().mockImplementation(async (_projectId: string, draft: KnowledgeDraft) => entry({ id: 'e-2', ...draft, createdBy: { kind: 'user', agentId: null, name: '' }, updatedBy: { kind: 'user', agentId: null, name: '' } })),
    updateKnowledge: vi.fn().mockImplementation(async (_projectId: string, id: string, draft: KnowledgeDraft) => entry({ id, ...draft, updatedBy: { kind: 'user', agentId: null, name: '' }, updatedAt: new Date(Date.now() + 1000).toISOString() })),
    deleteKnowledge: vi.fn().mockResolvedValue(undefined),
  } satisfies KnowledgeApi;
}

function renderDialog(api: KnowledgeApi, revision = 0) {
  const onClose = vi.fn();
  const view = render(<KnowledgeDialog api={api} projectId="p" projectName="Shop" revision={revision} onClose={onClose} />);
  return { onClose, rerender: (next: number) => view.rerender(<KnowledgeDialog api={api} projectId="p" projectName="Shop" revision={next} onClose={onClose} />) };
}

describe('KnowledgeDialog', () => {
  it('lists what the agents wrote, with its author', async () => {
    renderDialog(makeApi());

    const item = await screen.findByRole('listitem');
    expect(within(item).getByText('SQLite has one writer')).toBeInTheDocument();
    expect(within(item).getByText('Pitfall')).toBeInTheDocument();
    expect(within(item).getByText(/By Backend/)).toBeInTheDocument();
  });

  it('explains what it is when the project has none', async () => {
    renderDialog(makeApi([]));

    expect(await screen.findByText('No knowledge yet')).toBeInTheDocument();
  });

  it('the user adds an entry', async () => {
    const api = makeApi([]);
    renderDialog(api);
    await screen.findByText('No knowledge yet');

    fireEvent.click(screen.getByRole('button', { name: /New entry/ }));
    fireEvent.click(screen.getByLabelText('Decision'));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Answer in Spanish' } });
    fireEvent.change(screen.getByLabelText('Content'), { target: { value: 'The user talks in Spanish.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add entry' }));

    await waitFor(() => expect(api.createKnowledge).toHaveBeenCalledWith('p', { kind: 'decision', title: 'Answer in Spanish', content: 'The user talks in Spanish.' }));
    const item = await screen.findByRole('listitem');
    expect(within(item).getByText(/By you/)).toBeInTheDocument();
  });

  it('the user edits what an agent wrote', async () => {
    const api = makeApi();
    renderDialog(api);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit SQLite has one writer' }));
    fireEvent.change(screen.getByLabelText('Content'), { target: { value: 'Corrected.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.updateKnowledge).toHaveBeenCalledWith('p', 'e-1', { kind: 'pitfall', title: 'SQLite has one writer', content: 'Corrected.' }));
    expect(await screen.findByText('Corrected.')).toBeInTheDocument();
    expect(screen.getByText(/By Backend, edited by you/)).toBeInTheDocument();
  });

  it('asks before deleting', async () => {
    const api = makeApi();
    renderDialog(api);

    fireEvent.click(await screen.findByRole('button', { name: 'Delete SQLite has one writer' }));
    expect(api.deleteKnowledge).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('group', { name: 'Confirm deletion' })).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.deleteKnowledge).toHaveBeenCalledWith('p', 'e-1'));
    await waitFor(() => expect(screen.queryByRole('listitem')).not.toBeInTheDocument());
  });

  it('shows why it could not save', async () => {
    const api = makeApi();
    api.updateKnowledge.mockRejectedValue(new ApiError('validation_error', 'Use 2000 characters at most.', 422));
    renderDialog(api);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit SQLite has one writer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Use 2000 characters at most.');
    expect(screen.getByLabelText('Title')).toBeInTheDocument();
  });

  it('searches and filters on the server', async () => {
    const api = makeApi();
    renderDialog(api);
    await screen.findByRole('listitem');

    fireEvent.change(screen.getByLabelText('Search knowledge'), { target: { value: 'sqlite' } });
    await waitFor(() => expect(api.knowledge).toHaveBeenLastCalledWith('p', { query: 'sqlite', kind: null }));
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'decision' } });
    await waitFor(() => expect(api.knowledge).toHaveBeenLastCalledWith('p', { query: 'sqlite', kind: 'decision' }));
  });

  it('loads again when an agent changes the knowledge', async () => {
    const api = makeApi();
    const { rerender } = renderDialog(api);
    await screen.findByRole('listitem');
    api.knowledge.mockResolvedValue([entry({ id: 'e-3', title: 'Written by an agent just now' })]);

    rerender(1);

    expect(await screen.findByText('Written by an agent just now')).toBeInTheDocument();
  });

  it('says what it is under its title, and what the form does', async () => {
    renderDialog(makeApi());

    const dialog = await screen.findByRole('dialog', { name: 'Knowledge' });
    expect(within(dialog).getByText('What the agents of Shop share. They read it only when they search.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /New entry/ }));
    expect(screen.getByRole('dialog', { name: 'New entry' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit SQLite has one writer' }));
    expect(screen.getByRole('dialog', { name: 'Edit entry' })).toBeInTheDocument();
  });

  it('shows what is between backticks as code', async () => {
    renderDialog(makeApi([entry({ content: 'Measure with `make energy` first.' })]));

    const code = await screen.findByText('make energy');
    expect(code.tagName).toBe('CODE');
    expect(code.parentElement).toHaveTextContent('Measure with make energy first.');
  });

  it('shows the rest of a long entry when asked', async () => {
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
    const clientHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(80);
    try {
      renderDialog(makeApi());

      const more = await screen.findByRole('button', { name: 'Show more' });
      expect(screen.getByText(entry().content)).toHaveClass('is-clamped');
      fireEvent.click(more);
      expect(screen.getByText(entry().content)).not.toHaveClass('is-clamped');
      expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    } finally {
      scrollHeight.mockRestore();
      clientHeight.mockRestore();
    }
  });

  it('offers nothing more when the entry fits', async () => {
    renderDialog(makeApi());

    await screen.findByRole('listitem');
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('a deleted agent keeps its name', async () => {
    renderDialog(makeApi([entry({ createdBy: { kind: 'agent', agentId: null, name: 'Old agent' } })]));

    expect(await screen.findByText(/By Old agent/)).toBeInTheDocument();
  });
});
