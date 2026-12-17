import type { Tone } from './preferences';

let context: AudioContext | null = null;

/** Browsers only allow sound after the user interacts with the page, so call this from a click or a
 * key press. */
export function unlockSound(): void {
  if (typeof AudioContext === 'undefined') return;
  context ??= new AudioContext();
  if (context.state !== 'running') void context.resume().catch(() => undefined);
}

type Notes = { frequencies: number[]; gap: number; length: number; wave: OscillatorType; volume: number };

/** Made in the browser, so there are no audio files to ship. */
const notes: Record<Tone, Notes> = {
  chime: { frequencies: [660, 880], gap: 0.14, length: 0.24, wave: 'sine', volume: 0.16 },
  bell: { frequencies: [988, 1319], gap: 0.09, length: 0.7, wave: 'sine', volume: 0.12 },
  pop: { frequencies: [520], gap: 0, length: 0.12, wave: 'triangle', volume: 0.2 },
  pulse: { frequencies: [740, 740, 740], gap: 0.12, length: 0.07, wave: 'square', volume: 0.05 },
};

/** Silent until the user interacts with the page. */
export function playAttentionSound(tone: Tone = 'chime'): void {
  // The user can interact before anything listens for it, and the browser remembers.
  if (navigator.userActivation?.hasBeenActive) unlockSound();
  if (!context) return;
  const audio = context;
  const start = audio.currentTime;
  const { frequencies, gap, length, wave, volume } = notes[tone];
  frequencies.forEach((frequency, index) => {
    const at = start + index * gap;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = wave;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at + length + 0.02);
  });
}
