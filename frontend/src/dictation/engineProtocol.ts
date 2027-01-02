import type { RecognitionEvent } from './transcript';

/** Names and words of the project, which help to recognize them. */
export type DictationContext = { title: string; description: string };

export type EngineRequest =
  | { type: 'load'; wasmUrl: string; wasmRelaxedUrl: string; modelUrl: string; vadUrl: string }
  | { type: 'start'; language: string; context: DictationContext }
  | { type: 'audio'; samples: Float32Array }
  | { type: 'stop' };

export type EngineReply =
  | { type: 'ready' }
  | { type: 'started' }
  | { type: 'events'; events: RecognitionEvent[] }
  | { type: 'stopped' }
  | { type: 'error'; message: string };
