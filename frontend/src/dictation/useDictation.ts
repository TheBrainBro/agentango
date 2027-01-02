import { useCallback, useEffect, useRef, useSyncExternalStore, type KeyboardEvent } from 'react';

import { sharedDictation, type Dictation, type DictationPhase } from './dictation';
import type { DictationContext } from './engineProtocol';
import { withSpokenText } from './transcript';

export type DictationControl = {
  /** Of this composer: another one may be dictating. */
  phase: DictationPhase;
  progress: number | null;
  error: string | null;
  /** While it listens, the text comes from the microphone and cannot be edited. */
  listening: boolean;
  toggle: () => void;
  dismiss: () => void;
  /** Cmd or Ctrl + Shift + Space starts and stops it, and Escape stops it. Returns whether it used the key. */
  handleKey: (event: KeyboardEvent) => boolean;
};

export const DICTATION_SHORTCUT = navigator.platform?.startsWith('Mac') ? '⌘⇧Space' : 'Ctrl+Shift+Space';

/** Voice dictation into `draft`: what is said goes after the text that was there. */
export function useDictation({ draft, onDraftChange, context, dictation = sharedDictation() }: { draft: string; onDraftChange: (value: string) => void; context: DictationContext; dictation?: Dictation }): DictationControl {
  const owner = useRef({}).current;
  const state = useSyncExternalStore(dictation.subscribe, dictation.getState);
  const mine = state.owner === owner;
  const phase = mine ? state.phase : 'idle';
  const latest = useRef({ draft, onDraftChange, context });
  latest.current = { draft, onDraftChange, context };

  const toggle = useCallback(() => {
    const current = dictation.getState();
    if (current.owner === owner && (current.phase === 'preparing' || current.phase === 'listening')) {
      void dictation.stop();
      return;
    }
    if (current.owner === owner && current.phase === 'finishing') return;
    const before = latest.current.draft;
    void dictation.start({
      owner,
      context: latest.current.context,
      onText: (spoken) => latest.current.onDraftChange(withSpokenText(before, spoken)),
    });
  }, [dictation, owner]);

  const handleKey = useCallback((event: KeyboardEvent) => {
    const current = dictation.getState();
    const active = current.owner === owner && (current.phase === 'preparing' || current.phase === 'listening');
    const shortcut = event.code === 'Space' && event.shiftKey && (event.metaKey || event.ctrlKey);
    if (!shortcut && !(active && event.key === 'Escape')) return false;
    event.preventDefault();
    // Escape would also close the inspector.
    event.stopPropagation();
    if (shortcut) toggle();
    else void dictation.stop();
    return true;
  }, [dictation, owner, toggle]);

  // A composer that goes away stops its dictation.
  useEffect(() => () => {
    if (dictation.getState().owner === owner) void dictation.stop();
  }, [dictation, owner]);

  return {
    phase,
    progress: mine ? state.progress : null,
    error: mine ? state.error : null,
    listening: phase === 'listening' || phase === 'finishing',
    toggle,
    dismiss: () => dictation.dismiss(),
    handleKey,
  };
}
