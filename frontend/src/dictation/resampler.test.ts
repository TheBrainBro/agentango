import { describe, expect, it } from 'vitest';

import { PIECE_SAMPLES, Resampler, SPEECH_RATE } from './resampler';

function resample(rate: number, input: Float32Array, blocks = 128): Float32Array[] {
  const pieces: Float32Array[] = [];
  const resampler = new Resampler(rate, (piece) => pieces.push(piece));
  for (let start = 0; start < input.length; start += blocks) resampler.push(input.subarray(start, start + blocks));
  return pieces;
}

describe('Resampler', () => {
  it('gives 16 kHz pieces of 40 ms from a 48 kHz microphone', () => {
    const pieces = resample(48_000, new Float32Array(48_000));

    expect(pieces).toHaveLength(SPEECH_RATE / PIECE_SAMPLES);
    expect(pieces.every((piece) => piece.length === PIECE_SAMPLES)).toBe(true);
  });

  it('keeps a slow signal across the blocks of the microphone', () => {
    const input = Float32Array.from({ length: 44_100 }, (_, i) => Math.sin((2 * Math.PI * 200 * i) / 44_100));

    const output = resample(44_100, input).flatMap((piece) => Array.from(piece));

    output.slice(1).forEach((sample, index) => {
      const expected = Math.sin((2 * Math.PI * 200 * (index + 1)) / SPEECH_RATE);
      expect(Math.abs(sample - expected)).toBeLessThan(0.02);
    });
  });

  it('passes 16 kHz audio through unchanged', () => {
    const input = Float32Array.from({ length: PIECE_SAMPLES * 2 + 1 }, (_, i) => i / 1000);

    const [first] = resample(SPEECH_RATE, input, 100);

    expect(Array.from(first)).toEqual(Array.from(input.subarray(0, PIECE_SAMPLES)));
  });
});
