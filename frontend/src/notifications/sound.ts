let context: AudioContext | null = null;

/** Browsers only allow sound after the user interacts with the page, so call this from a click or a
 * key press. */
export function unlockSound(): void {
  if (typeof AudioContext === 'undefined') return;
  context ??= new AudioContext();
  if (context.state !== 'running') void context.resume().catch(() => undefined);
}

/** Two short notes. Silent until the user interacts with the page. */
export function playAttentionSound(): void {
  // The user can interact before anything listens for it, and the browser remembers.
  if (navigator.userActivation?.hasBeenActive) unlockSound();
  if (!context) return;
  const audio = context;
  const start = audio.currentTime;
  [660, 880].forEach((frequency, index) => {
    const at = start + index * 0.14;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.16, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.24);
    oscillator.connect(volume).connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.26);
  });
}
