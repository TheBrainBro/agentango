import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { preferencesOf } from '../preferences/preferences';
import { Composer } from './Composer';

const context = { name: 'context', description: 'Show the context', argumentHint: '', aliases: [] };
const compact = { name: 'compact', description: 'Free up context', argumentHint: '<instructions>', aliases: [] };
const review = { name: 'code-review', description: 'Review the changes', argumentHint: '', aliases: ['review'] };

function renderComposer(loadCommands: Parameters<typeof Composer>[0]['loadCommands'] = async () => [context, compact, review]) {
  const onSubmit = vi.fn();
  function Example() {
    const [draft, setDraft] = useState('');
    return <Composer draft={draft} preferences={preferencesOf({})} models={[]} provider="Claude Code" startsNewSession={false} answersQuestion={false} loadCommands={loadCommands} onDraftChange={setDraft} onPreferencesChange={vi.fn()} onSubmit={onSubmit} />;
  }
  render(<Example />);
  const input = screen.getByRole<HTMLTextAreaElement>('textbox');
  return { input, onSubmit, type: (value: string) => fireEvent.change(input, { target: { value } }) };
}

const selected = () => screen.getByRole('option', { selected: true }).textContent;

describe('commands in the composer', () => {
  it('filters while the user types, and Enter completes before it sends', async () => {
    const { input, onSubmit, type } = renderComposer();
    type('/');
    expect(await screen.findAllByRole('option')).toHaveLength(3);

    type('/co');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(selected()).toContain('/compact');
    expect(input).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { selected: true }).id);

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('/compact ');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('/compact');
  });

  it('sends at once a command that is already complete', async () => {
    const { input, onSubmit, type } = renderComposer();
    type('/context');
    await screen.findByRole('option');
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('/context');
  });

  it('goes around the list with the arrows, and takes a click', async () => {
    const { input, type } = renderComposer();
    type('/');
    await screen.findAllByRole('option');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(selected()).toContain('/code-review');

    fireEvent.click(screen.getByRole('option', { name: /\/context/ }));
    expect(input).toHaveValue('/context ');
  });

  it('closes with Escape without closing what is around it', async () => {
    const onEscape = vi.fn();
    window.addEventListener('keydown', onEscape);
    const { input, type } = renderComposer();
    type('/');
    await screen.findAllByRole('option');
    fireEvent.keyDown(input, { key: 'Escape' });
    window.removeEventListener('keydown', onEscape);

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onEscape).not.toHaveBeenCalled();
    expect(input).toHaveValue('/');
  });

  it('says when the commands could not be loaded, and still sends', async () => {
    const { input, onSubmit, type } = renderComposer(async () => { throw new Error('No answer'); });
    type('/context');
    expect(screen.getByRole('status')).toHaveTextContent('Loading the commands');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('could not be loaded'));
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('/context');
  });

  it('does not ask for them until the user writes a command', () => {
    const load = vi.fn(async () => [context]);
    const { type } = renderComposer(load);
    type('Fix src/main.ts');
    expect(load).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
