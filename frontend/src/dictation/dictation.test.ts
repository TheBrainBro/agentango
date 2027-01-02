import { describe, expect, it, vi } from 'vitest';

import type { DictationStatus } from '../api/contracts';
import { Dictation, type DictationDependencies } from './dictation';
import type { EngineReply, EngineRequest } from './engineProtocol';
import { MicrophoneError } from './microphone';

const FILES = { wasm: 'a-tinyasr.wasm', wasmRelaxed: 'b-tinyasr-relaxed.wasm', model: 'c-en-ru-uk.tzf', vad: 'd-silero_vad.onnx' };
const status = (state: DictationStatus['state'], received = 0, error: string | null = null): DictationStatus => ({ state, language: 'en', received, total: 100, error, files: state === 'ready' ? FILES : null });
const word = (text: string) => ({ text, start: 0, end: 0 });

/** A worker that answers like the real one, and says what it was asked. */
class FakeWorker {
  onmessage: ((event: MessageEvent<EngineReply>) => void) | null = null;
  requests: EngineRequest[] = [];
  failLoad: string | null = null;
  postMessage(request: EngineRequest) {
    this.requests.push(request);
    if (request.type === 'load') this.reply(this.failLoad ? { type: 'error', message: this.failLoad } : { type: 'ready' });
    if (request.type === 'start') this.reply({ type: 'started' });
    if (request.type === 'stop') {
      this.reply({ type: 'events', events: [{ type: 'replace', words: [word('Review'), word('it.')] }] });
      this.reply({ type: 'stopped' });
    }
  }
  terminate() {}
  reply(data: EngineReply) { queueMicrotask(() => this.onmessage?.({ data } as MessageEvent<EngineReply>)); }
  types() { return this.requests.map((request) => request.type); }
}

function setup({ statuses = [status('ready')], microphone }: { statuses?: DictationStatus[]; microphone?: DictationDependencies['openMicrophone'] } = {}) {
  const worker = new FakeWorker();
  const queue = [...statuses];
  const next = () => Promise.resolve(queue.length > 1 ? queue.shift()! : queue[0]);
  const close = vi.fn();
  let speak: (samples: Float32Array) => void = () => {};
  const api = { dictation: vi.fn(next), downloadDictation: vi.fn(next) };
  const dictation = new Dictation({
    api,
    createWorker: () => worker,
    openMicrophone: microphone ?? (async (onPiece) => { speak = onPiece; return { close }; }),
    wait: () => Promise.resolve(),
  });
  const texts: Array<[string, boolean]> = [];
  const owner = {};
  const recipient = { owner, context: { title: 'Dev', description: 'agentango' }, onText: (text: string, final: boolean) => texts.push([text, final]) };
  return { dictation, worker, api, close, texts, owner, recipient, speak: (samples: Float32Array) => speak(samples) };
}

describe('Dictation', () => {
  it('listens with the model that is here, and gives the live text', async () => {
    const { dictation, worker, recipient, owner, texts, speak } = setup();

    await dictation.start(recipient);
    speak(new Float32Array(640));
    worker.reply({ type: 'events', events: [{ type: 'partial', open: [word('Review')], tail: [] }] });
    await Promise.resolve();

    expect(dictation.getState()).toEqual({ phase: 'listening', progress: null, error: null, owner });
    expect(worker.requests[0]).toEqual({ type: 'load', wasmUrl: '/api/v1/dictation/files/a-tinyasr.wasm/', wasmRelaxedUrl: '/api/v1/dictation/files/b-tinyasr-relaxed.wasm/', modelUrl: '/api/v1/dictation/files/c-en-ru-uk.tzf/', vadUrl: '/api/v1/dictation/files/d-silero_vad.onnx/' });
    expect(worker.requests[1]).toEqual({ type: 'start', language: 'en', context: { title: 'Dev', description: 'agentango' } });
    expect(worker.types()).toContain('audio');
    expect(texts).toEqual([['Review', false]]);
  });

  it('closes the microphone and gives the text of the last pass when it stops', async () => {
    const { dictation, recipient, close, texts } = setup();
    await dictation.start(recipient);

    await dictation.stop();

    expect(close).toHaveBeenCalled();
    expect(texts.at(-1)).toEqual(['Review it.', true]);
    expect(dictation.getState().phase).toBe('idle');
  });

  it('downloads the model the first time, with its progress', async () => {
    const { dictation, api, recipient } = setup({ statuses: [status('missing'), status('downloading', 25), status('downloading', 75), status('ready')] });
    const progress: Array<number | null> = [];
    dictation.subscribe(() => progress.push(dictation.getState().progress));

    await dictation.start(recipient);

    expect(api.downloadDictation).toHaveBeenCalledTimes(1);
    expect(progress).toContain(0.25);
    expect(progress).toContain(0.75);
    expect(dictation.getState().phase).toBe('listening');
  });

  it('loads the model once for every dictation', async () => {
    const { dictation, worker, recipient } = setup();

    await dictation.start(recipient);
    await dictation.stop();
    await dictation.start(recipient);

    expect(worker.types().filter((type) => type === 'load')).toHaveLength(1);
  });

  it('says why the download failed, and tries again the next time', async () => {
    const { dictation, api, recipient } = setup({ statuses: [status('missing'), status('failed', 0, 'The speech model could not be downloaded.'), status('ready')] });

    await dictation.start(recipient);
    const failed = dictation.getState();
    await dictation.start(recipient);

    expect(failed.error).toBe('The speech model could not be downloaded.');
    expect(failed.phase).toBe('idle');
    expect(api.dictation).toHaveBeenCalledTimes(2);
    expect(dictation.getState().phase).toBe('listening');
  });

  it('says when the microphone is not allowed, and leaves no recognition running', async () => {
    const denied = 'Agentango cannot use the microphone. Allow it in the settings of your system or browser.';
    const { dictation, worker, recipient } = setup({ microphone: () => Promise.reject(new MicrophoneError(denied)) });

    await dictation.start(recipient);

    expect(dictation.getState().error).toBe(denied);
    expect(worker.types().at(-1)).toBe('stop');
  });

  it('says when the model cannot be loaded', async () => {
    const { dictation, worker, recipient } = setup();
    worker.failLoad = 'The speech model could not be loaded.';

    await dictation.start(recipient);

    expect(dictation.getState().error).toBe('The speech model could not be loaded.');
  });

  it('opens no microphone when it is stopped while the model downloads', async () => {
    const microphone = vi.fn();
    const { dictation, recipient } = setup({ statuses: [status('downloading', 10), status('ready')], microphone });

    const started = dictation.start(recipient);
    await dictation.stop();
    await started;

    expect(microphone).not.toHaveBeenCalled();
    expect(dictation.getState()).toEqual({ phase: 'idle', progress: null, error: null, owner: null });
  });

  it('stops the dictation of one composer when another one starts', async () => {
    const first = setup();
    const other = { ...first.recipient, owner: {} };

    await first.dictation.start(first.recipient);
    await first.dictation.start(other);

    expect(first.texts.at(-1)).toEqual(['Review it.', true]);
    expect(first.dictation.getState().owner).toBe(other.owner);
  });
});
