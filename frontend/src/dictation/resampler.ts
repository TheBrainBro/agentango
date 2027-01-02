export const SPEECH_RATE = 16_000;
/** 40 ms at 16 kHz. */
export const PIECE_SAMPLES = 640;

/**
 * Turns audio at `inputRate` into 16 kHz pieces of `PIECE_SAMPLES`, by linear interpolation. Above
 * 32 kHz each sample is first averaged with its neighbours, so what is too high for 16 kHz does not
 * fold back as noise.
 */
export class Resampler {
  private readonly step: number;
  // Where the next output sample falls, counted from the first sample of the next input.
  private position = 0;
  private previous = 0;
  private lastRaw = 0;
  private pending = new Float32Array(PIECE_SAMPLES);
  private filled = 0;

  constructor(inputRate: number, private readonly onPiece: (piece: Float32Array) => void) {
    this.step = inputRate / SPEECH_RATE;
  }

  push(input: Float32Array) {
    const length = input.length;
    if (length === 0) return;
    const smoothed = this.step >= 2 ? this.smooth(input) : input;
    let position = this.position;
    while (position < length - 1) {
      const index = Math.floor(position);
      const fraction = position - index;
      const from = index < 0 ? this.previous : smoothed[index];
      this.emit(from + (smoothed[index + 1] - from) * fraction);
      position += this.step;
    }
    this.position = position - length;
    this.previous = smoothed[length - 1];
  }

  private smooth(input: Float32Array): Float32Array {
    const output = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const before = i > 0 ? input[i - 1] : this.lastRaw;
      const after = i + 1 < input.length ? input[i + 1] : input[i];
      output[i] = (before + input[i] + after) / 3;
    }
    this.lastRaw = input[input.length - 1];
    return output;
  }

  private emit(sample: number) {
    this.pending[this.filled++] = sample;
    if (this.filled === PIECE_SAMPLES) {
      this.onPiece(this.pending);
      this.pending = new Float32Array(PIECE_SAMPLES);
      this.filled = 0;
    }
  }
}
