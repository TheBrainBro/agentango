import { X } from 'lucide-react';

import head from '../brand/head.webp';
import wordmark from '../brand/wordmark.webp';
import { useEscape } from '../menu/useEscape';

type AboutDialogProps = {
  onClose: () => void;
};

/** The brand and the version. No links yet: the repository and its docs are still private. */
export function AboutDialog({ onClose }: AboutDialogProps) {
  useEscape(onClose);

  return (
    <div className="overlay" onMouseDown={onClose}>
      <section className="dialog about-dialog" role="dialog" aria-modal="true" aria-label="About Agentango" onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" className="about-close" autoFocus aria-label="Close" onClick={onClose}><X size={18} /></button>
        <div className="about-brand">
          <img src={head} width={92} height={72} alt="" />
          <img src={wordmark} width={170} height={35} alt="Agentango" />
        </div>
        <p className="about-slogan">Make your agents dance.</p>
        <dl className="about-facts">
          <div><dt>Version</dt><dd>{__APP_VERSION__}</dd></div>
        </dl>
      </section>
    </div>
  );
}
