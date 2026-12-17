import { useEffect } from 'react';

/** Closes a dialog with Escape, and only the dialog, not the inspector behind it. */
export function useEscape(onEscape: () => void): void {
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // An open menu inside the dialog closes first, on its own.
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      event.stopPropagation();
      // While composing a character, like in Japanese, Escape only cancels the composition.
      if (!event.isComposing) onEscape();
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [onEscape]);
}
