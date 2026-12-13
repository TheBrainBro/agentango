import { X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import { useEscape } from '../menu/useEscape';
import { projectSlug } from './slug';

export type ProjectDraft = { name: string; slug: string; localPath: string };

type ProjectDialogProps = {
  /** The project to change. Without it, the dialog creates one. */
  project?: { name: string; slug: string; localPath: string };
  /** Why the folder cannot change now. */
  folderLockedReason?: string;
  /** The other projects. Names that only differ in case or symbols share a slug, and names without Latin letters get a
   * random one, so both are compared. */
  existingProjects: Array<{ name: string; slug: string }>;
  /** Rejects with the reason when the project cannot be saved. */
  onSave: (draft: ProjectDraft) => Promise<void>;
  onCancel: () => void;
};

export function ProjectDialog({ project, folderLockedReason, existingProjects, onSave, onCancel }: ProjectDialogProps) {
  const [name, setName] = useState(project?.name ?? '');
  const [localPath, setLocalPath] = useState(project?.localPath ?? '');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Read while rendering, because the name field takes the focus before any effect runs.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => () => opener?.focus(), [opener]);

  useEscape(() => {
    if (!submitting) onCancel();
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // The same name keeps its slug, because some slugs are random.
    const slug = project && name.trim() === project.name ? project.slug : projectSlug(name);
    const draft = { name: name.trim(), slug, localPath: localPath.trim() };
    if (!draft.name || (!draft.localPath && !folderLockedReason)) return setError('Enter a name and a folder.');
    const taken = existingProjects.some((other) => other.slug === draft.slug || other.name.toLowerCase() === draft.name.toLowerCase());
    if (taken) return setError('There is already a project with this name.');
    setSubmitting(true);
    setError(null);
    try {
      await onSave(draft);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The project could not be saved.');
      setSubmitting(false);
    }
  };

  return (
    <div className="overlay creation-overlay" onMouseDown={submitting ? undefined : onCancel}>
      <section className="dialog creation-dialog" role="dialog" aria-modal="true" aria-labelledby="project-dialog-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span>
            <strong id="project-dialog-title">{project ? 'Edit project' : 'New project'}</strong>
            <small>{project ? 'Its agents keep their history' : 'Add the agents afterwards'}</small>
          </span>
          <button type="button" aria-label="Close" disabled={submitting} onClick={onCancel}><X size={18} /></button>
        </header>
        <form className="body creation-form" onSubmit={(event) => void submit(event)} noValidate>
          <div className="form-field">
            <label htmlFor="project-name">Project name</label>
            <input id="project-name" autoFocus={!project || Boolean(project.localPath)} value={name} onChange={(event) => setName(event.target.value)} placeholder="My Project" />
          </div>
          <div className="form-field">
            <label htmlFor="project-location">Project location</label>
            <input id="project-location" autoFocus={Boolean(project && !project.localPath)} value={localPath} disabled={Boolean(folderLockedReason)} onChange={(event) => setLocalPath(event.target.value)} placeholder="/Users/name/my-project" aria-describedby="project-location-help" spellCheck={false} />
            <small id="project-location-help">{folderLockedReason ?? 'The folder on this computer that contains your code.'}</small>
          </div>
          {error && <span className="field-error" role="alert">{error}</span>}
          <div className="dialog-actions">
            <button type="button" disabled={submitting} onClick={onCancel}>Cancel</button>
            <button className="primary" type="submit" disabled={submitting}>{project ? (submitting ? 'Saving...' : 'Save') : submitting ? 'Creating project...' : 'Create project'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
