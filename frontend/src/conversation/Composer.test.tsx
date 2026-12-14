import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { preferencesOf } from '../preferences/preferences';
import { fixtureModel } from '../test/fixtures';
import { Composer } from './Composer';

const models = [fixtureModel({ name: 'Default (Opus 5.5)' }), fixtureModel({ id: 'opus', name: 'Opus 5.5' })];

function renderComposer(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  const onSubmit = vi.fn();
  const onPreferencesChange = vi.fn();
  render(<Composer draft=" Run the tests " preferences={preferencesOf({})} models={models} provider="Codex" startsNewSession={false} answersQuestion={false} onDraftChange={vi.fn()} onPreferencesChange={onPreferencesChange} onSubmit={onSubmit} {...props} />);
  return { onSubmit, onPreferencesChange, input: screen.getByRole('textbox') };
}

describe('Composer', () => {
  it('sends with Enter, without the spaces around the text', () => {
    const { input, onSubmit } = renderComposer();
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('Run the tests');
  });

  it('leaves Shift+Enter to the browser, which adds a line', () => {
    const { input, onSubmit } = renderComposer();
    const event = createEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    fireEvent(input, event);

    expect(event.defaultPrevented).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not send while an input method confirms a word', () => {
    const { input, onSubmit } = renderComposer();
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not send an empty message', () => {
    const { input, onSubmit } = renderComposer({ draft: '  ' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('changes how the agent runs from the next message', () => {
    const { onPreferencesChange } = renderComposer();
    fireEvent.click(screen.getByRole('button', { name: 'Model: Default (Opus 5.5)' }));
    expect(screen.getByText('From your next message')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Opus 5.5' }));
    expect(onPreferencesChange).toHaveBeenCalledWith({ model: 'opus', reasoningEffort: '', approvalMode: 'ask' });
  });

  it.each([
    ['Claude Code', 'Right away, also during a task'],
    ['Codex', 'From your next message'],
  ])('says when the approvals of %s change', (provider, note) => {
    renderComposer({ provider });
    fireEvent.click(screen.getByRole('button', { name: 'Approvals: Ask every time' }));

    expect(screen.getByText(note)).toBeInTheDocument();
  });
});
