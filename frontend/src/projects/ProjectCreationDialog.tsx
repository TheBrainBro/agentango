import { X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import { projectSlug } from './slug';

export type ProjectDraft = { name: string; slug: string; localPath: string };

type ProjectCreationDialogProps = {
  /** Names that only differ in case or symbols share a slug, and names without Latin letters get a
   * random one, so both are compared. */
  existingProjects: Array<{ name: string; slug: string }>;
  /** Rejects with the reason when the project cannot be created. */
  onCreate: (draft: ProjectDraft) => Promise<void>;
  onCancel: () => void;
};

export function ProjectCreationDialog({ existingProjects, onCreate, onCancel }: ProjectCreationDialogProps) {
  const [name, setName] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Read while rendering, because the name field takes the focus before any effect runs.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => () => opener?.focus(), [opener]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Only the dialog closes, not the inspector behind it.
      event.stopPropagation();
      if (!submitting) onCancel();
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [onCancel, submitting]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const draft = { name: name.trim(), slug: projectSlug(name), localPath: localPath.trim() };
    if (!draft.name || !draft.localPath) return setError('Enter a name and a folder.');
    const taken = existingProjects.some((project) => project.slug === draft.slug || project.name.toLowerCase() === draft.name.toLowerCase());
    if (taken) return setError('There is already a project with this name.');
    setSubmitting(true);
    setError(null);
    try {
      await onCreate(draft);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The project could not be created.');
      setSubmitting(false);
    }
  };

  return (
    <div className="overlay creation-overlay" onMouseDown={submitting ? undefined : onCancel}>
      <section className="dialog creation-dialog" role="dialog" aria-modal="true" aria-labelledby="new-project-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span>
            <strong id="new-project-title">New project</strong>
            <small>Add the agents afterwards</small>
          </span>
          <button type="button" aria-label="Close" disabled={submitting} onClick={onCancel}><X size={18} /></button>
        </header>
        <form className="body creation-form" onSubmit={(event) => void submit(event)} noValidate>
          <div className="form-field">
            <label htmlFor="project-name">Project name</label>
            <input id="project-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="My Project" />
          </div>
          <div className="form-field">
            <label htmlFor="project-location">Project location</label>
            <input id="project-location" value={localPath} onChange={(event) => setLocalPath(event.target.value)} placeholder="/Users/name/my-project" aria-describedby="project-location-help" spellCheck={false} />
            <small id="project-location-help">The folder on this computer that contains your code.</small>
          </div>
          {error && <span className="field-error" role="alert">{error}</span>}
          <div className="dialog-actions">
            <button type="button" disabled={submitting} onClick={onCancel}>Cancel</button>
            <button className="primary" type="submit" disabled={submitting}>{submitting ? 'Creating project...' : 'Create project'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
