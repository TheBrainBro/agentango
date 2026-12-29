import { X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import type { ApiProject } from '../api/contracts';
import { EnvironmentsPanel } from '../environments/EnvironmentsPanel';
import { useEnvironmentEditor, type EnvironmentEditor, type EnvironmentsApi } from '../environments/useEnvironmentEditor';
import { MemoryPanel } from '../memory/MemoryPanel';
import { useMemoryEditor, type MemoryApi, type MemoryEditor } from '../memory/useMemoryEditor';
import { useEscape } from '../menu/useEscape';
import { ProjectIconField } from './ProjectIconField';
import { useProjectIconEditor, type ProjectIconApi, type ProjectIconEditor } from './useProjectIconEditor';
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
  /** Whether the agents of the project use BrainBro, in its own tab, with the environments. */
  memory?: MemoryEditor;
  /** The icon of the project. Only a project that exists has one. */
  icon?: ProjectIconEditor;
  /** Closes the dialog and opens Settings, where BrainBro is connected. */
  onOpenSettings?: () => void;
  /** Rejects with the reason when the project cannot be saved. */
  onSave: (draft: ProjectDraft) => Promise<void>;
  onCancel: () => void;
};

type Tab = 'General' | 'Environments' | 'Memory';

/** The dialog that edits a project, with its environments and its memory. */
type ProjectEditDialogProps = Omit<ProjectDialogProps, 'environments' | 'memory' | 'icon'> & {
  api: EnvironmentsApi & MemoryApi & ProjectIconApi;
  projectId: string;
  iconUpdatedAt?: string | null;
  /** The project after its icon changed. */
  onIconChange?: (project: ApiProject) => void;
};

export function ProjectEditDialog({ api, projectId, iconUpdatedAt, onIconChange, ...props }: ProjectEditDialogProps) {
  const environments = useEnvironmentEditor(api, projectId);
  const memory = useMemoryEditor(api, projectId);
  const icon = useProjectIconEditor(api, projectId, iconUpdatedAt, (project) => onIconChange?.(project));
  return <ProjectDialog {...props} environments={environments} memory={memory} icon={icon} />;
}

export function ProjectDialog({ project, folderLockedReason, existingProjects, environments, memory, icon, onOpenSettings, onSave, onCancel }: ProjectDialogProps) {
  const tabs: Tab[] = ['General', ...(environments ? ['Environments' as const] : []), ...(memory ? ['Memory' as const] : [])];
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
    if (memory?.dirty) {
      try {
        await memory.save();
      } catch {
        setTab('Memory');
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

  const folder = !project?.localPath && !localPath.trim()
    ? 'missing'
    : project && localPath.trim() !== project.localPath ? 'changed' : undefined;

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
        {tabs.length > 1 && (
          <nav className="tabs" role="tablist" aria-label="Project sections">
            {tabs.map((item) => (
              <button type="button" role="tab" key={item} aria-selected={tab === item} className={tab === item ? 'active' : ''} onClick={() => setTab(item)}>
                {item}{(item === 'Environments' && environments?.dirty) || (item === 'Memory' && memory?.dirty) ? ' •' : ''}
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
              {icon && project && <ProjectIconField editor={icon} name={name.trim() || project.name} />}
              {error && <span className="field-error" role="alert">{error}</span>}
            </>
          )}
          {tab === 'Environments' && environments && <EnvironmentsPanel editor={environments} folder={folder} onOpenGeneral={() => setTab('General')} />}
          {tab === 'Memory' && memory && <MemoryPanel editor={memory} onOpenSettings={onOpenSettings} />}
          <div className="dialog-actions">
            <button type="button" disabled={submitting} onClick={onCancel}>Cancel</button>
            <button className="primary" type="submit" disabled={submitting}>{project ? (submitting ? 'Saving...' : 'Save') : submitting ? 'Creating project...' : 'Create project'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
