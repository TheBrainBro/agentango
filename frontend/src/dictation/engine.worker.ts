/// <reference lib="webworker" />
// Speech recognition off the page: TinyASR, built for WebAssembly, with one thread. The library does
// all the work (live text, the second pass, Silero VAD, the end of a sentence): this only moves
// bytes and JSON. Its C API is in https://github.com/dkaraush/tinyasr/blob/main/include/tinyasr.h.

import type { EngineReply, EngineRequest } from './engineProtocol';

type Pointer = number;
type Exports = {
  memory: WebAssembly.Memory;
  tinyasr_alloc(bytes: number): Pointer;
  tinyasr_dealloc(pointer: Pointer, bytes: number): void;
  tinyasr_clock(): Pointer;
  tinyasr_load(asr: Pointer, asrLength: number, vad: Pointer, vadLength: number, error: Pointer, errorLength: number): Pointer;
  tinyasr_session_new(models: Pointer, lang: Pointer, clock: Pointer, beam: number, lowCpu: number, error: Pointer, errorLength: number): Pointer;
  tinyasr_session_set_context(session: Pointer, title: Pointer, description: Pointer, caption: Pointer, score: number): void;
  tinyasr_session_push(session: Pointer, pcm: Pointer, samples: number): Pointer;
  tinyasr_session_finish(session: Pointer): Pointer;
  tinyasr_session_free(session: Pointer): void;
};

const ERROR_BYTES = 512;
// Greedy second pass: beam 4 is about 20% slower in WebAssembly, for little gain in dictation.
const BEAM = 1;

const scope = self as unknown as DedicatedWorkerGlobalScope;
let engine: Exports | null = null;
let models: Pointer = 0;
let session: Pointer = 0;

const bytes = () => new Uint8Array(engine!.memory.buffer);

function put(data: Uint8Array): [Pointer, number] {
  const pointer = engine!.tinyasr_alloc(data.length);
  bytes().set(data, pointer);
  return [pointer, data.length];
}

function release([pointer, length]: [Pointer, number]) { engine!.tinyasr_dealloc(pointer, length); }

function cString(text: string): [Pointer, number] { return put(new TextEncoder().encode(`${text}\0`)); }

function readString(pointer: Pointer): string {
  if (!pointer) return '';
  const memory = bytes();
  let end = pointer;
  while (memory[end]) end++;
  return new TextDecoder().decode(memory.subarray(pointer, end));
}

/** Calls `make` with room for an error message, and throws it when `make` gives no object. */
function create(make: (error: Pointer) => Pointer, fallback: string): Pointer {
  const error = engine!.tinyasr_alloc(ERROR_BYTES);
  bytes()[error] = 0;
  try {
    const created = make(error);
    if (!created) throw new Error(readString(error) || fallback);
    return created;
  } finally {
    engine!.tinyasr_dealloc(error, ERROR_BYTES);
  }
}

async function download(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`The speech model could not be read (${response.status}).`);
  return response.arrayBuffer();
}

async function load(request: Extract<EngineRequest, { type: 'load' }>) {
  if (engine) return;
  const files = Promise.all([download(request.modelUrl), download(request.vadUrl)]);
  // The same results, faster, where relaxed SIMD is there.
  const relaxed = await download(request.wasmRelaxedUrl);
  const module = await WebAssembly.compile(WebAssembly.validate(relaxed) ? relaxed : await download(request.wasmUrl));
  const [model, vad] = await files;
  const instance = await WebAssembly.instantiate(module, { env: { now: () => performance.now() / 1000 } });
  engine = instance.exports as unknown as Exports;
  const asr = put(new Uint8Array(model));
  const silero = put(new Uint8Array(vad));
  try {
    models = create((error) => engine!.tinyasr_load(asr[0], asr[1], silero[0], silero[1], error, ERROR_BYTES), 'The speech model could not be loaded.');
  } finally {
    release(asr);
    release(silero);
  }
}

function events(pointer: Pointer) {
  const text = readString(pointer);
  reply({ type: 'events', events: text ? JSON.parse(text) : [] });
}

function start(language: string, context: { title: string; description: string }) {
  stop();
  const lang = cString(language);
  try {
    session = create((error) => engine!.tinyasr_session_new(models, lang[0], engine!.tinyasr_clock(), BEAM, 0, error, ERROR_BYTES), 'Dictation could not start.');
  } finally {
    release(lang);
  }
  if (context.title || context.description) {
    const title = cString(context.title);
    const description = cString(context.description);
    const caption = cString('');
    engine!.tinyasr_session_set_context(session, title[0], description[0], caption[0], 0);
    [title, description, caption].forEach(release);
  }
}

function push(samples: Float32Array) {
  if (!session) return;
  const length = samples.length * 4;
  const pointer = engine!.tinyasr_alloc(length);
  new Float32Array(engine!.memory.buffer, pointer, samples.length).set(samples);
  try {
    events(engine!.tinyasr_session_push(session, pointer, samples.length));
  } finally {
    engine!.tinyasr_dealloc(pointer, length);
  }
}

function stop() {
  if (!session) return;
  events(engine!.tinyasr_session_finish(session));
  engine!.tinyasr_session_free(session);
  session = 0;
}

function reply(message: EngineReply) { scope.postMessage(message); }

scope.onmessage = async ({ data }: MessageEvent<EngineRequest>) => {
  try {
    if (data.type === 'load') {
      await load(data);
      reply({ type: 'ready' });
    } else if (data.type === 'start') {
      start(data.language, data.context);
      reply({ type: 'started' });
    } else if (data.type === 'audio') {
      push(data.samples);
    } else if (data.type === 'stop') {
      stop();
      reply({ type: 'stopped' });
    }
  } catch (error) {
    if (data.type === 'load') engine = null;
    reply({ type: 'error', message: error instanceof Error ? error.message : 'Dictation stopped working.' });
  }
};
