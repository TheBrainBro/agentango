// The microphone at its own rate, as 16 kHz mono pieces of 40 ms for the speech recognition.
// A 16 kHz AudioContext on a 48 kHz input gives silence on some setups, so the rate changes here.

import { Resampler } from './resampler';

// The scope of an audio worklet, which the types of a page do not have.
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class DictationResampler extends AudioWorkletProcessor {
  private readonly resampler = new Resampler(sampleRate, (piece) => this.port.postMessage(piece, [piece.buffer]));

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (channel) this.resampler.push(channel);
    return true;
  }
}

registerProcessor('dictation-resampler', DictationResampler);
