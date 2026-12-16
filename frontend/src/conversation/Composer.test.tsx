import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

describe('Composer with images', () => {
  const png = (name = 'screen.png') => new File(['png'], name, { type: 'image/png' });

  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }));
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderWithImages(props: Partial<Parameters<typeof Composer>[0]> = {}) {
    const onSubmit = vi.fn();
    function Stateful() {
      const [attachments, setAttachments] = useState<File[]>([]);
      return <Composer draft="What is wrong here?" preferences={preferencesOf({})} models={models} provider="Codex" startsNewSession={false} answersQuestion={false} attachments={attachments} onAttachmentsChange={setAttachments} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={onSubmit} {...props} />;
    }
    const { container } = render(<Stateful />);
    return { onSubmit, input: screen.getByRole('textbox'), form: container.querySelector('form')!, fileInput: container.querySelector<HTMLInputElement>('input[type=file]')! };
  }

  it('attaches chosen, pasted and dropped images, and sends them with the text', () => {
    const { input, form, fileInput, onSubmit } = renderWithImages();
    const chosen = png('chosen.png');
    const pasted = png('pasted.png');
    const dropped = png('dropped.png');

    fireEvent.change(fileInput, { target: { files: [chosen] } });
    fireEvent.paste(input, { clipboardData: { files: [pasted] } });
    fireEvent.drop(form, { dataTransfer: { files: [dropped], types: ['Files'] } });

    expect(screen.getAllByRole('img').map((image) => image.getAttribute('alt'))).toEqual(['chosen.png', 'pasted.png', 'dropped.png']);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('What is wrong here?', [chosen, pasted, dropped]);
  });

  it('removes an image before sending', () => {
    const { input, fileInput, onSubmit } = renderWithImages();
    const kept = png('kept.png');
    fireEvent.change(fileInput, { target: { files: [png('removed.png'), kept] } });

    fireEvent.click(screen.getByRole('button', { name: 'Remove removed.png' }));
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('What is wrong here?', [kept]);
  });

  it('says why a file cannot go, and keeps the rest', () => {
    const { fileInput } = renderWithImages();

    fireEvent.change(fileInput, { target: { files: [png(), new File(['text'], 'notes.txt', { type: 'text/plain' })] } });

    expect(screen.getByRole('alert')).toHaveTextContent('notes.txt is not a PNG, JPEG, GIF or WebP image.');
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('sends images without text', () => {
    const { input, fileInput, onSubmit } = renderWithImages({ draft: '  ' });
    const button = screen.getByRole('button', { name: 'Send' });
    expect(button).toBeDisabled();
    const image = png();

    fireEvent.change(fileInput, { target: { files: [image] } });
    expect(button).toBeEnabled();
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('', [image]);
  });

  it('does not send a command with images', () => {
    const { input, fileInput, onSubmit } = renderWithImages({ draft: '/compact' });
    fireEvent.change(fileInput, { target: { files: [png()] } });

    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('A command cannot have images.');
  });

  it('only takes text as the answer to a question', () => {
    const { input } = renderWithImages({ answersQuestion: true });

    expect(screen.getByRole('button', { name: 'Attach images' })).toBeDisabled();
    fireEvent.paste(input, { clipboardData: { files: [png()] } });
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Answer the question of the agent before you send images.');
  });
});
