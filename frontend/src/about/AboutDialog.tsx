import { X } from 'lucide-react';

import { Logo } from '../brand/Logo';
import { useEscape } from '../menu/useEscape';

type AboutDialogProps = {
  onClose: () => void;
};

/** Which version runs and where. No links yet: the repository and its docs are still private. */
export function AboutDialog({ onClose }: AboutDialogProps) {
  useEscape(onClose);

  return (
    <div className="overlay" onMouseDown={onClose}>
      <section className="dialog about-dialog" role="dialog" aria-modal="true" aria-labelledby="about-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <strong id="about-title">About Agentango</strong>
          <button type="button" autoFocus aria-label="Close" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="body">
          <div className="about-brand"><Logo /></div>
          <p className="muted">A local control center for your coding agents.</p>
          <dl className="about-facts">
            <div><dt>Version</dt><dd>{__APP_VERSION__}</dd></div>
            <div><dt>Running at</dt><dd>{window.location.host}</dd></div>
          </dl>
        </div>
      </section>
    </div>
  );
}
