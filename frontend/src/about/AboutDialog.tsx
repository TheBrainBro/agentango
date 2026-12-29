import { BookOpen, X } from 'lucide-react';

import head from '../brand/head.webp';
import wordmark from '../brand/wordmark.webp';
import { useEscape } from '../menu/useEscape';
import { GitHubLogo } from '../settings/GitHubLogo';

type AboutDialogProps = {
  onClose: () => void;
};

export const DOCS_URL = 'https://github.com/TheBrainBro/agentango/tree/develop/docs';
export const SOURCE_URL = 'https://github.com/TheBrainBro/agentango';

/** The brand, the version, and where its docs and code are. */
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
        <div className="about-links">
          <a href={DOCS_URL} target="_blank" rel="noreferrer"><BookOpen size={16} aria-hidden="true" /> Docs</a>
          <a href={SOURCE_URL} target="_blank" rel="noreferrer"><GitHubLogo /> Source code</a>
        </div>
      </section>
    </div>
  );
}
