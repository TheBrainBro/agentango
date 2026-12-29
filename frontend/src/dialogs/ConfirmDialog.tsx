import { X, type LucideIcon } from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';

import { useEscape } from '../menu/useEscape';

type ConfirmDialogProps = {
  title: string;
  /** One line under the title. */
  summary?: string;
  children?: ReactNode;
  confirmLabel: string;
  busyLabel?: string;
  icon: LucideIcon;
  /** Danger for what cannot be undone. */
  tone: 'primary' | 'danger';
  /** While the action runs, the dialog stays open and cannot be confirmed again. */
  busy?: boolean;
  error?: string | null;
  /** Has to be stable. */
  onCancel: () => void;
  onConfirm: () => void;
};

/** Asks before an action. The desktop app cannot show `window.confirm`: it always answers no. */
export function ConfirmDialog({ title, summary, children, confirmLabel, busyLabel, icon: Icon, tone, busy = false, error, onCancel, onConfirm }: ConfirmDialogProps) {
  useEscape(onCancel);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy) onConfirm();
  };

  return (
    <div className="overlay" onMouseDown={onCancel}>
      <section className="dialog confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span><strong id="confirm-title">{title}</strong>{summary && <small>{summary}</small>}</span>
          <button type="button" aria-label="Close" onClick={onCancel}><X size={18} /></button>
        </header>
        <form className="body creation-form" onSubmit={submit}>
          {children}
          {error && <p className="creation-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" autoFocus onClick={onCancel}>Cancel</button>
            <button className={tone} type="submit" disabled={busy}><Icon size={15} aria-hidden="true" /> {busy && busyLabel ? busyLabel : confirmLabel}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
