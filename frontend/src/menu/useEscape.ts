import { useEffect } from 'react';

/** Closes a dialog with Escape, and only the dialog, not the inspector behind it. */
export function useEscape(onEscape: () => void): void {
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      // While composing a character, like in Japanese, Escape only cancels the composition.
      if (!event.isComposing) onEscape();
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [onEscape]);
}
