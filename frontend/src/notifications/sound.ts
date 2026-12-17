import type { Tone } from './preferences';

let context: AudioContext | null = null;

/** Browsers only allow sound after the user interacts with the page, so call this from a click or a
 * key press. */
export function unlockSound(): void {
  if (typeof AudioContext === 'undefined') return;
  context ??= new AudioContext();
  if (context.state !== 'running') void context.resume().catch(() => undefined);
}

/** Notes played together at `at` seconds, for `length` seconds. */
type Hit = { at: number; frequencies: number[]; length: number };
type Sound = { hits: Hit[]; wave: OscillatorType; volume: number; /** Softens bright waves, in Hz. */ filter?: number };

const notesOf = (frequencies: number[], gap: number, length: number): Hit[] => frequencies.map((frequency, index) => ({ at: index * gap, frequencies: [frequency], length }));

// The chords of the tango ending: A minor, E7 and A minor again, short and marked ("chan-chan").
const A_MINOR = [110, 220, 261.63, 329.63];
const E_SEVEN = [82.41, 207.65, 246.94, 293.66];

/** Made in the browser, so there are no audio files to ship. */
const sounds: Record<Tone, Sound> = {
  chime: { hits: notesOf([660, 880], 0.14, 0.24), wave: 'sine', volume: 0.16 },
  bell: { hits: notesOf([988, 1319], 0.09, 0.7), wave: 'sine', volume: 0.12 },
  pop: { hits: notesOf([520], 0, 0.12), wave: 'triangle', volume: 0.2 },
  pulse: { hits: notesOf([740, 740, 740], 0.12, 0.07), wave: 'square', volume: 0.05 },
  // A reed sound, like a bandoneon: a sawtooth with the bright part filtered out.
  tango: {
    hits: [
      { at: 0, frequencies: A_MINOR, length: 0.22 },
      { at: 0.36, frequencies: E_SEVEN, length: 0.12 },
      { at: 0.54, frequencies: A_MINOR, length: 0.34 },
    ],
    wave: 'sawtooth',
    volume: 0.06,
    filter: 1400,
  },
};

/** Silent until the user interacts with the page. */
export function playAttentionSound(tone: Tone = 'chime'): void {
  // The user can interact before anything listens for it, and the browser remembers.
  if (navigator.userActivation?.hasBeenActive) unlockSound();
  if (!context) return;
  const audio = context;
  const start = audio.currentTime;
  const { hits, wave, volume, filter } = sounds[tone];
  let output: AudioNode = audio.destination;
  if (filter) {
    const lowpass = audio.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = filter;
    lowpass.connect(audio.destination);
    output = lowpass;
  }
  for (const { at, frequencies, length } of hits) {
    const begin = start + at;
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, begin);
    gain.gain.exponentialRampToValueAtTime(volume, begin + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, begin + length);
    gain.connect(output);
    for (const frequency of frequencies) {
      const oscillator = audio.createOscillator();
      oscillator.type = wave;
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      oscillator.start(begin);
      oscillator.stop(begin + length + 0.02);
    }
  }
}
