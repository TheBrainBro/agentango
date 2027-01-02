import { LoaderCircle, Mic, Square } from 'lucide-react';

import './dictation.css';
import { DICTATION_SHORTCUT, type DictationControl } from './useDictation';

function label({ phase, progress }: DictationControl): string {
  if (phase === 'preparing') return progress === null ? 'Preparing dictation…' : `Downloading the speech model, ${Math.round(progress * 100)}%`;
  if (phase === 'listening') return 'Stop dictation';
  if (phase === 'finishing') return 'Finishing the text…';
  return 'Dictate';
}

/** Starts and stops dictation. The first time, it downloads the speech model, about 37 MB. */
export function DictationButton({ dictation, disabled = false }: { dictation: DictationControl; disabled?: boolean }) {
  const { phase, toggle } = dictation;
  const text = label(dictation);
  const busy = phase === 'preparing' || phase === 'finishing';
  const title = phase === 'idle' ? `Dictate in English (${DICTATION_SHORTCUT}). The text stays here until you send it.` : phase === 'listening' ? `${text} (${DICTATION_SHORTCUT} or Escape)` : text;
  return (
    <button
      className={`composer-attach dictation-button${phase === 'listening' ? ' is-listening' : ''}`}
      type="button"
      aria-label={text}
      aria-pressed={phase === 'listening'}
      title={title}
      disabled={disabled || phase === 'finishing'}
      onClick={toggle}
      // Keeps the focus in the text, where the shortcut works.
      onMouseDown={(event) => event.preventDefault()}
    >
      {busy ? <LoaderCircle className="dictation-spinner" size={16} aria-hidden="true" /> : phase === 'listening' ? <Square size={13} fill="currentColor" aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
    </button>
  );
}

/** Says why dictation stopped, with a way to close it. */
export function DictationError({ dictation }: { dictation: DictationControl }) {
  if (!dictation.error) return null;
  return (
    <p className="composer-rejected dictation-error" role="alert">
      {dictation.error}{' '}
      <button type="button" className="dictation-dismiss" onClick={dictation.dismiss}>Dismiss</button>
    </p>
  );
}

/** What the screen reader says while the model downloads or the text comes. */
export function DictationStatusLine({ dictation }: { dictation: DictationControl }) {
  const { phase } = dictation;
  const text = phase === 'listening' ? 'Listening. What you say appears in the text.' : phase === 'idle' ? '' : label(dictation);
  return <span className="sr-only" aria-live="polite">{text}</span>;
}
