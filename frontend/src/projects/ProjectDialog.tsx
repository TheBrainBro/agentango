import { X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import { EnvironmentsPanel } from '../environments/EnvironmentsPanel';
import { useEnvironmentEditor, type EnvironmentEditor, type EnvironmentsApi } from '../environments/useEnvironmentEditor';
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
  /** The environments of the project, in their own tab. Only a project that exists has them. */
  environments?: EnvironmentEditor;
  /** Rejects with the reason when the project cannot be saved. */
  onSave: (draft: ProjectDraft) => Promise<void>;
  onCancel: () => void;
};

type Tab = 'General' | 'Environments';
const TABS: Tab[] = ['General', 'Environments'];

/** The dialog that edits a project, with its environments. */
export function ProjectEditDialog({ api, projectId, ...props }: Omit<ProjectDialogProps, 'environments'> & { api: EnvironmentsApi; projectId: string }) {
  const environments = useEnvironmentEditor(api, projectId);
  return <ProjectDialog {...props} environments={environments} />;
}

export function ProjectDialog({ project, folderLockedReason, existingProjects, environments, onSave, onCancel }: ProjectDialogProps) {
  const [name, setName] = useState(project?.name ?? '');
  const [localPath, setLocalPath] = useState(project?.localPath ?? '');
  const [tab, setTab] = useState<Tab>('General');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Read while rendering, because the name field takes the focus before any effect runs.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => () => opener?.focus(), [opener]);

  useEscape(() => {
    if (!submitting) onCancel();
  });

  const generalError = (message: string) => {
    setTab('General');
    setError(message);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // The same name keeps its slug, because some slugs are random.
    const slug = project && name.trim() === project.name ? project.slug : projectSlug(name);
    const draft = { name: name.trim(), slug, localPath: localPath.trim() };
    if (!draft.name || (!draft.localPath && !folderLockedReason)) return generalError('Enter a name and a folder.');
    const taken = existingProjects.some((other) => other.slug === draft.slug || other.name.toLowerCase() === draft.name.toLowerCase());
    if (taken) return generalError('There is already a project with this name.');
    setSubmitting(true);
    setError(null);
    // The environments go first: saving the project closes the dialog.
    if (environments?.dirty) {
      try {
        await environments.save();
      } catch {
        setTab('Environments');
        setSubmitting(false);
        return;
      }
    }
    try {
      await onSave(draft);
    } catch (caught) {
      generalError(caught instanceof Error ? caught.message : 'The project could not be saved.');
      setSubmitting(false);
    }
  };

  const folderNote = !project?.localPath && !localPath.trim()
    ? 'Add the folder of the project in General, and Agentango will look there for its environments file.'
    : project && localPath.trim() !== project.localPath
      ? 'Save the new folder, and open Edit again to look for the environments file there.'
      : undefined;

  return (
    <div className="overlay creation-overlay" onMouseDown={submitting ? undefined : onCancel}>
      <section className={`dialog creation-dialog ${environments ? 'environments-dialog' : ''}`} role="dialog" aria-modal="true" aria-labelledby="project-dialog-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span>
            <strong id="project-dialog-title">{project ? 'Edit project' : 'New project'}</strong>
            <small>{project ? 'Its agents keep their history' : 'Add the agents afterwards'}</small>
          </span>
          <button type="button" aria-label="Close" disabled={submitting} onClick={onCancel}><X size={18} /></button>
        </header>
        {environments && (
          <nav className="tabs" role="tablist" aria-label="Project sections">
            {TABS.map((item) => (
              <button type="button" role="tab" key={item} aria-selected={tab === item} className={tab === item ? 'active' : ''} onClick={() => setTab(item)}>
                {item}{item === 'Environments' && environments.dirty ? ' •' : ''}
              </button>
            ))}
          </nav>
        )}
        <form className="body creation-form" onSubmit={(event) => void submit(event)} noValidate>
          {tab === 'General' && (
            <>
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
            </>
          )}
          {tab === 'Environments' && environments && <EnvironmentsPanel editor={environments} folderNote={folderNote} />}
          <div className="dialog-actions">
            <button type="button" disabled={submitting} onClick={onCancel}>Cancel</button>
            <button className="primary" type="submit" disabled={submitting}>{project ? (submitting ? 'Saving...' : 'Save') : submitting ? 'Creating project...' : 'Create project'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
