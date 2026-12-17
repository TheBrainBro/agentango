import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { FolderPlus, Sparkles, X } from 'lucide-react';
import type { ApiProvider, RepositoryWorktrees } from '../api/contracts';
import { AttachedImages, AttachImagesButton, useImageAttachments } from '../conversation/ImageAttachments';
import { useEscape } from '../menu/useEscape';
import { PreferencePicker } from '../preferences/PreferencePicker';
import { WorkspaceField } from '../workspace/WorkspaceField';
import { ProviderPicker } from './ProviderPicker';
import { TaskConversationToggle } from './TaskConversationToggle';
import { isReady } from './providers';

import {
  validateAgentDraft,
  type AgentDraft,
  type AgentDraftErrors,
} from './creation';

type AgentCreationDialogProps = {
  draft: AgentDraft;
  projects: Array<{ name: string; repositories: string[] }>;
  creationMode: 'toolbar' | 'canvas';
  providers: ApiProvider[];
  worktrees: RepositoryWorktrees | null;
  /** The agents that already work in the folder of the chosen codebase. */
  sharedWith: string[];
  /** Why the last attempt failed. */
  error: string | null;
  submitting: boolean;
  onChange: (draft: AgentDraft) => void;
  onCancel: () => void;
  onCreate: (draft: AgentDraft) => void;
  /** Opens the project, to give it the folder that it does not have. */
  onAddFolder: () => void;
};

export function AgentCreationDialog({
  draft,
  projects,
  creationMode,
  providers,
  worktrees,
  sharedWith,
  error,
  submitting,
  onChange,
  onCancel,
  onCreate,
  onAddFolder,
}: AgentCreationDialogProps) {
  const [errors, setErrors] = useState<AgentDraftErrors>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const projectRef = useRef<HTMLSelectElement>(null);
  const repositoryRef = useRef<HTMLSelectElement>(null);
  const instructionRef = useRef<HTMLTextAreaElement>(null);

  useEscape(onCancel);
  const images = useImageAttachments({
    attachments: draft.attachments,
    onChange: (attachments) => onChange({ ...draft, attachments }),
  });

  const selectedProject = projects.find((project) => project.name === draft.project);
  const selectedProvider = providers.find((provider) => provider.name === draft.provider);
  const providerReady = selectedProvider !== undefined && isReady(selectedProvider);
  const codebases = selectedProject?.repositories ?? [];

  const update = <Key extends keyof AgentDraft>(key: Key, value: AgentDraft[Key]) => {
    onChange({ ...draft, [key]: value });
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const nextErrors = validateAgentDraft(draft);
    if (!providerReady) nextErrors.provider = 'Choose a provider that is ready.';
    setErrors(nextErrors);

    const firstError = (['instruction', 'name', 'project', 'repository'] as const).find(
      (field) => nextErrors[field],
    );
    if (firstError || nextErrors.provider) {
      const refs = {
        name: nameRef,
        project: projectRef,
        repository: repositoryRef,
        instruction: instructionRef,
      };
      if (firstError) refs[firstError].current?.focus();
      return;
    }

    onCreate(draft);
  };

  const submitWithKeys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  return (
    <div className="overlay creation-overlay" onMouseDown={onCancel}>
      <section
        className="dialog creation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-agent-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <span>
            <strong id="new-agent-title">New agent</strong>
            <small>
              {creationMode === 'canvas'
                ? 'Create at the selected canvas position'
                : 'Create at the center of the current view'}
            </small>
          </span>
          <button type="button" aria-label="Close" onClick={onCancel}>
            <X size={18} />
          </button>
        </header>
        <form className="body creation-form" onSubmit={submit} noValidate>
          <ProviderPicker providers={providers} value={draft.provider} onChange={(provider) => {
            onChange({ ...draft, provider, model: '', reasoningEffort: '', approvalMode: 'ask' });
            setErrors((current) => ({ ...current, provider: undefined }));
          }} />
          {errors.provider && !providerReady && <span className="field-error" role="alert">{errors.provider}</span>}
          <div className="form-field">
            <label htmlFor="agent-instruction">What should this agent do first?</label>
            <div className={`task-box${images.dragging ? ' is-dropping' : ''}`} {...images.dropTarget}>
              <AttachedImages files={draft.attachments} onRemove={images.remove} />
              <textarea
                ref={instructionRef}
                id="agent-instruction"
                value={draft.instruction}
                onChange={(event) => update('instruction', event.target.value)}
                onKeyDown={submitWithKeys}
                onPaste={images.paste}
                aria-invalid={Boolean(errors.instruction)}
                aria-describedby={errors.instruction ? 'agent-instruction-error' : undefined}
                autoFocus
                placeholder="Review the open issues and propose what to do next"
              />
              <div className="composer-tools">
                <AttachImagesButton title="Attach images. You can also paste or drop them." onAttach={images.attach} />
                <PreferencePicker preferences={draft} models={selectedProvider?.configuration.models ?? []} onChange={({ model, reasoningEffort, approvalMode }) => onChange({ ...draft, model, reasoningEffort, approvalMode })} />
              </div>
            </div>
            {images.rejected && <p className="composer-rejected" role="alert">{images.rejected}</p>}
            {errors.instruction ? (
              <span id="agent-instruction-error" className="field-error" role="alert">
                {errors.instruction}
              </span>
            ) : <small>Optional. Without it, the agent waits for you or for work from other agents.</small>}
          </div>
          <div className="form-pair">
            <div className="form-field">
              <label htmlFor="agent-name">Name</label>
              <input
                ref={nameRef}
                id="agent-name"
                value={draft.name}
                onChange={(event) => update('name', event.target.value)}
                aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? 'agent-name-error' : undefined}
                placeholder="Developer"
              />
              {errors.name && <span id="agent-name-error" className="field-error" role="alert">{errors.name}</span>}
            </div>
            <div className="form-field">
              <label htmlFor="agent-project">Project</label>
              <select ref={projectRef} id="agent-project" value={draft.project} onChange={(event) => {
                const nextProject = projects.find((project) => project.name === event.target.value);
                onChange({ ...draft, project: event.target.value, repository: nextProject?.repositories[0] ?? '', baseBranch: '' });
              }} aria-invalid={Boolean(errors.project)} aria-describedby={errors.project ? 'agent-project-error' : undefined}>
                <option value="" disabled>Choose a project</option>
                {projects.map((project) => <option key={project.name} value={project.name}>{project.name}</option>)}
              </select>
              {errors.project && (
                <span id="agent-project-error" className="field-error" role="alert">{errors.project}</span>
              )}
            </div>
          </div>
          {/* There is no codebase field to show this in. */}
          {selectedProject && codebases.length === 0 && (
            <div className="field-notice" role="alert">
              <span>This project has no folder, so its agents have nowhere to work.</span>
              <button type="button" onClick={onAddFolder}><FolderPlus size={15} aria-hidden="true" /> Add folder</button>
            </div>
          )}
          {codebases.length > 1 && <div className="form-field">
            <label htmlFor="agent-repository">Codebase</label>
            <select
              ref={repositoryRef}
              id="agent-repository"
              value={draft.repository}
              onChange={(event) => onChange({ ...draft, repository: event.target.value, baseBranch: '' })}
              aria-invalid={Boolean(errors.repository)}
              aria-describedby={errors.repository ? 'agent-repository-error' : undefined}
            >
              {codebases.map((repository) => (
                <option key={repository} value={repository}>{repository}</option>
              ))}
            </select>
            <small>Choose a codebase when this project contains more than one.</small>
            {errors.repository && (
              <span id="agent-repository-error" className="field-error" role="alert">
                {errors.repository}
              </span>
            )}
          </div>}
          {codebases.length > 0 && <WorkspaceField ownWorktree={draft.ownWorktree} baseBranch={draft.baseBranch} worktrees={worktrees} sharedWith={sharedWith} onChange={(change) => onChange({ ...draft, ...change })} />}
          <TaskConversationToggle checked={draft.newConversationPerTask} onChange={(newConversationPerTask) => onChange({ ...draft, newConversationPerTask })} />
          {error && <p className="creation-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" onClick={onCancel}>Cancel</button>
            <button className="primary" type="submit" disabled={submitting}>
              <Sparkles size={15} />
              {submitting ? 'Creating…' : 'Create agent'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

