/**
 * Keeps Backspace from going back in history. In the desktop app, WebKit goes back when Backspace
 * is pressed outside a text field, and back is the page shown while the backend starts.
 */
export function keepBackspaceFromGoingBack(target: Window = window): () => void {
  const handleKey = (event: KeyboardEvent) => {
    if (event.key !== 'Backspace' || event.defaultPrevented) return;
    if (isEditable(event.target)) return;
    event.preventDefault();
  };
  target.addEventListener('keydown', handleKey);
  return () => target.removeEventListener('keydown', handleKey);
}

/** Inputs that take text, so Backspace deletes in them. */
const textInputTypes = new Set([
  'text', 'search', 'url', 'tel', 'email', 'password', 'number',
  'date', 'datetime-local', 'month', 'time', 'week',
]);

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('[contenteditable]:not([contenteditable="false"])')) return true;
  if (target instanceof HTMLTextAreaElement) return !target.readOnly && !target.disabled;
  if (target instanceof HTMLInputElement) {
    return textInputTypes.has(target.type) && !target.readOnly && !target.disabled;
  }
  return false;
}
