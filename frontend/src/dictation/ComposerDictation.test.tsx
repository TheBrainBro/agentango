import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { Composer } from '../conversation/Composer';
import { preferencesOf } from '../preferences/preferences';
import { Dictation } from './dictation';
import type { EngineReply, EngineRequest } from './engineProtocol';
import { MicrophoneError, type Microphone } from './microphone';

const engine = vi.hoisted(() => ({ dictation: null as unknown as Dictation }));
vi.mock('./dictation', async (original) => ({ ...(await original<typeof import('./dictation')>()), sharedDictation: () => engine.dictation }));

const word = (text: string) => ({ text, start: 0, end: 0 });
const FILES = { wasm: 'a', wasmRelaxed: 'b', model: 'c', vad: 'd' };

let worker: { onmessage: ((event: MessageEvent<EngineReply>) => void) | null; postMessage: (request: EngineRequest) => void; terminate: () => void };
let openMicrophone: Mock<(onPiece: (samples: Float32Array) => void) => Promise<Microphone>>;

function reply(data: EngineReply) { act(() => worker.onmessage?.({ data } as MessageEvent<EngineReply>)); }

beforeEach(() => {
  worker = {
    onmessage: null,
    postMessage(request) {
      const answer: EngineReply | null = request.type === 'load' ? { type: 'ready' } : request.type === 'stop' ? { type: 'stopped' } : null;
      if (request.type === 'stop') queueMicrotask(() => worker.onmessage?.({ data: { type: 'events', events: [{ type: 'commit', words: [word('then'), word('push.')] }] } } as MessageEvent<EngineReply>));
      if (answer) queueMicrotask(() => worker.onmessage?.({ data: answer } as MessageEvent<EngineReply>));
    },
    terminate() {},
  };
  openMicrophone = vi.fn(async () => ({ close: () => {} }));
  const ready = { state: 'ready' as const, language: 'en', received: 1, total: 1, error: null, files: FILES };
  engine.dictation = new Dictation({
    api: { dictation: async () => ready, downloadDictation: async () => ready },
    createWorker: () => worker,
    openMicrophone: (onPiece) => openMicrophone(onPiece),
    wait: async () => {},
  });
});

function DraftComposer({ onSubmit }: { onSubmit: (text: string) => void }) {
  const [draft, setDraft] = useState('Check it,');
  return <Composer draft={draft} preferences={preferencesOf({})} models={[]} provider="Codex" startsNewSession={false} answersQuestion={false} onDraftChange={setDraft} onPreferencesChange={vi.fn()} onSubmit={onSubmit} />;
}

describe('dictation in the composer', () => {
  it('writes what is said after the draft, and sends only when the user does', async () => {
    const onSubmit = vi.fn();
    render(<DraftComposer onSubmit={onSubmit} />);
    const input = screen.getByRole('textbox');

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    await screen.findByRole('button', { name: 'Stop dictation' });
    reply({ type: 'events', events: [{ type: 'partial', open: [word('then')], tail: [word('pus')] }] });

    expect(input).toHaveValue('Check it, then pus');
    expect(input).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }));
    await screen.findByRole('button', { name: 'Dictate' });

    expect(input).toHaveValue('Check it, then push.');
    expect(input).not.toHaveAttribute('readonly');
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith('Check it, then push.');
  });

  it('starts and stops with the keyboard shortcut and Escape', async () => {
    render(<DraftComposer onSubmit={vi.fn()} />);
    const input = screen.getByRole('textbox');

    fireEvent.keyDown(input, { key: ' ', code: 'Space', metaKey: true, shiftKey: true });
    await screen.findByRole('button', { name: 'Stop dictation' });
    fireEvent.keyDown(input, { key: 'Escape' });

    await screen.findByRole('button', { name: 'Dictate' });
  });

  it('says when the microphone cannot be used', async () => {
    openMicrophone.mockRejectedValue(new MicrophoneError('No microphone was found.'));
    render(<DraftComposer onSubmit={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No microphone was found.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});
