import { AgentangoApi, dictationFileUrl } from '../api/client';
import type { DictationStatus } from '../api/contracts';
import type { DictationContext, EngineReply, EngineRequest } from './engineProtocol';
import { MicrophoneError, openMicrophone, type Microphone } from './microphone';
import { applyEvents, EMPTY_TRANSCRIPT, transcriptText, type Transcript } from './transcript';

/**
 * `preparing`: the speech model downloads (`progress`, from 0 to 1) or loads. `finishing`: the
 * microphone is closed and the last pass runs over the whole recording.
 */
export type DictationPhase = 'idle' | 'preparing' | 'listening' | 'finishing';
export type DictationState = { phase: DictationPhase; progress: number | null; error: string | null; owner: object | null };

/** Where the text of one dictation goes, as it is heard. `final` once it is done. */
export type Recipient = { owner: object; context: DictationContext; onText: (spoken: string, final: boolean) => void };

type EngineWorker = Pick<Worker, 'postMessage' | 'terminate'> & { onmessage: ((event: MessageEvent<EngineReply>) => void) | null };

export type DictationDependencies = {
  api: Pick<AgentangoApi, 'dictation' | 'downloadDictation'>;
  createWorker: () => EngineWorker;
  openMicrophone: (onPiece: (samples: Float32Array) => void) => Promise<Microphone>;
  wait: (ms: number) => Promise<void>;
};

const POLL_MS = 500;
const IDLE: DictationState = { phase: 'idle', progress: null, error: null, owner: null };

class Cancelled extends Error {}

/**
 * One dictation at a time, for the whole page: there is one microphone, and the model, about 120
 * MiB once loaded, stays in one worker for every composer.
 */
export class Dictation {
  private state: DictationState = IDLE;
  private readonly listeners = new Set<() => void>();
  private worker: EngineWorker | null = null;
  private loaded: Promise<void> | null = null;
  private waiting: { expected: EngineReply['type']; resolve: () => void; reject: (error: Error) => void } | null = null;
  private microphone: Microphone | null = null;
  private recipient: Recipient | null = null;
  private transcript: Transcript = EMPTY_TRANSCRIPT;
  // A new start or a stop makes the one before it give up.
  private attempt = 0;

  constructor(private readonly dependencies: DictationDependencies) {}

  getState = (): DictationState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Starts listening for `recipient`, getting the model first if it is not here. */
  async start(recipient: Recipient): Promise<void> {
    if (this.state.phase !== 'idle') await this.stop();
    const attempt = ++this.attempt;
    this.recipient = recipient;
    this.transcript = EMPTY_TRANSCRIPT;
    this.set({ phase: 'preparing', progress: null, error: null, owner: recipient.owner });
    try {
      await this.prepare(attempt);
      // Before the microphone, so its first words are heard.
      this.post({ type: 'start', language: 'en', context: recipient.context });
      let microphone: Microphone;
      try {
        microphone = await this.dependencies.openMicrophone((samples) => this.post({ type: 'audio', samples }));
      } catch (error) {
        this.post({ type: 'stop' });
        throw error;
      }
      if (attempt !== this.attempt) {
        microphone.close();
        this.post({ type: 'stop' });
        return;
      }
      this.microphone = microphone;
      this.set({ phase: 'listening', progress: null, error: null, owner: recipient.owner });
    } catch (error) {
      if (error instanceof Cancelled || attempt !== this.attempt) return;
      this.fail(error instanceof MicrophoneError || error instanceof EngineError ? error.message : 'Dictation could not start.');
    }
  }

  /** Stops listening and waits for the last pass, which may correct the live text. */
  async stop(): Promise<void> {
    const attempt = ++this.attempt;
    const { phase } = this.state;
    if (phase !== 'listening') {
      if (phase !== 'idle' || this.state.error) this.finish();
      return;
    }
    this.microphone?.close();
    this.microphone = null;
    this.set({ ...this.state, phase: 'finishing' });
    try {
      await this.request({ type: 'stop' }, 'stopped');
    } catch {
      // The text heard so far stays.
    }
    if (attempt !== this.attempt) return;
    this.recipient?.onText(transcriptText(this.transcript), true);
    this.finish();
  }

  /** Forgets an error, so the button is ready again. */
  dismiss() {
    if (this.state.error) this.finish();
  }

  private async prepare(attempt: number) {
    if (!this.loaded) {
      this.loaded = this.load(attempt);
      // A failed load can be tried again.
      this.loaded.catch(() => { this.loaded = null; });
    }
    await this.loaded;
    if (attempt !== this.attempt) throw new Cancelled();
  }

  private async load(attempt: number) {
    const status = await this.download(attempt);
    const files = status.files!;
    this.worker ??= this.createWorker();
    this.set({ ...this.state, progress: null });
    await this.request({ type: 'load', wasmUrl: dictationFileUrl(files.wasm), wasmRelaxedUrl: dictationFileUrl(files.wasmRelaxed), modelUrl: dictationFileUrl(files.model), vadUrl: dictationFileUrl(files.vad) }, 'ready');
  }

  private async download(attempt: number): Promise<DictationStatus> {
    const { api, wait } = this.dependencies;
    let status = await api.dictation().catch(() => { throw new EngineError('Agentango is not reachable. Try again in a moment.'); });
    if (status.state === 'missing' || status.state === 'failed') status = await api.downloadDictation();
    while (status.state === 'downloading') {
      if (attempt !== this.attempt) throw new Cancelled();
      this.set({ ...this.state, progress: status.total ? status.received / status.total : 0 });
      await wait(POLL_MS);
      status = await api.dictation();
    }
    if (status.state !== 'ready' || !status.files) throw new EngineError(status.error ?? 'The speech model could not be downloaded.');
    return status;
  }

  private createWorker(): EngineWorker {
    const worker = this.dependencies.createWorker();
    worker.onmessage = ({ data }) => this.receive(data);
    return worker;
  }

  private receive(reply: EngineReply) {
    if (reply.type === 'events') {
      this.transcript = applyEvents(this.transcript, reply.events);
      if (this.state.phase === 'listening') this.recipient?.onText(transcriptText(this.transcript), false);
      return;
    }
    const waiting = this.waiting;
    if (waiting && (reply.type === waiting.expected || reply.type === 'error')) {
      this.waiting = null;
      if (reply.type === 'error') waiting.reject(new EngineError(reply.message));
      else waiting.resolve();
    } else if (reply.type === 'error') {
      this.microphone?.close();
      this.microphone = null;
      this.fail(reply.message);
    }
  }

  private request(message: EngineRequest, expected: EngineReply['type']): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiting = { expected, resolve, reject };
      this.post(message);
    });
  }

  private post(message: EngineRequest) {
    this.worker?.postMessage(message, message.type === 'audio' ? [message.samples.buffer] : []);
  }

  private fail(message: string) {
    this.recipient = null;
    this.set({ phase: 'idle', progress: null, error: message, owner: this.state.owner });
  }

  private finish() {
    this.recipient = null;
    this.set(IDLE);
  }

  private set(state: DictationState) {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
}

class EngineError extends Error {}

let shared: Dictation | null = null;

/** The dictation of the page, created the first time it is used. */
export function sharedDictation(): Dictation {
  shared ??= new Dictation({
    api: new AgentangoApi(),
    createWorker: () => new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'agentango-dictation' }),
    openMicrophone,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  return shared;
}
