import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const FEEDBACK_MS = 2000;

type Feedback = 'Copied' | 'Could not copy';

/** A block of code with a button that copies its text. The button does not scroll with the code. */
export function CodeBlock({ children }: { children: ReactNode }) {
  const codeRef = useRef<HTMLPreElement>(null);
  const timer = useRef<number>(undefined);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    // Markdown ends every block with a line break. In a terminal, pasting it would run the command.
    const text = codeRef.current?.textContent?.replace(/\n$/, '') ?? '';
    // An empty block would erase what the user had in the clipboard.
    if (!text) return;
    let result: Feedback = 'Copied';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      result = 'Could not copy';
    }
    window.clearTimeout(timer.current);
    setFeedback(result);
    timer.current = window.setTimeout(() => setFeedback(null), FEEDBACK_MS);
  };

  const Icon = feedback === 'Copied' ? Check : Copy;
  return (
    <div className="code-block">
      <pre ref={codeRef}>{children}</pre>
      <div className="code-copy">
        <span role="status">{feedback}</span>
        <button type="button" aria-label="Copy code" title="Copy code" onClick={() => void copy()}><Icon size={14} aria-hidden="true" /></button>
      </div>
    </div>
  );
}
