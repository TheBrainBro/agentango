import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Composer } from './Composer';

const models = [{ id: '', name: 'Provider default' }, { id: 'opus', name: 'Opus' }];

function renderComposer(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  const onSubmit = vi.fn();
  const onModelChange = vi.fn();
  render(<Composer draft=" Run the tests " model="" models={models} startsNewSession={false} answersQuestion={false} onDraftChange={vi.fn()} onModelChange={onModelChange} onSubmit={onSubmit} {...props} />);
  return { onSubmit, onModelChange, input: screen.getByRole('textbox') };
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

  it('changes the model, and keeps one that is not in the list', () => {
    const { onModelChange } = renderComposer({ model: 'older-model' });
    const select = screen.getByRole('combobox', { name: 'Model' });

    expect(select).toHaveDisplayValue('older-model');
    fireEvent.change(select, { target: { value: 'opus' } });
    expect(onModelChange).toHaveBeenCalledWith('opus');
  });
});
