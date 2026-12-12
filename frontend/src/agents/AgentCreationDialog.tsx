import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Sparkles, X } from 'lucide-react';

import {
  validateAgentDraft,
  type AgentDraft,
  type AgentDraftErrors,
} from './creation';

type AgentCreationDialogProps = {
  draft: AgentDraft;
  projects: string[];
  repositories: string[];
  creationMode: 'toolbar' | 'canvas';
  onChange: (draft: AgentDraft) => void;
  onCancel: () => void;
  onCreate: (draft: AgentDraft) => void;
};

export function AgentCreationDialog({
  draft,
  projects,
  repositories,
  creationMode,
  onChange,
  onCancel,
  onCreate,
}: AgentCreationDialogProps) {
  const [errors, setErrors] = useState<AgentDraftErrors>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const projectRef = useRef<HTMLInputElement>(null);
  const repositoryRef = useRef<HTMLInputElement>(null);
  const instructionRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [onCancel]);

  const update = <Key extends keyof AgentDraft>(key: Key, value: AgentDraft[Key]) => {
    onChange({ ...draft, [key]: value });
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const nextErrors = validateAgentDraft(draft);
    setErrors(nextErrors);

    const firstError = (['name', 'project', 'repository', 'instruction'] as const).find(
      (field) => nextErrors[field],
    );
    if (firstError) {
      const refs = {
        name: nameRef,
        project: projectRef,
        repository: repositoryRef,
        instruction: instructionRef,
      };
      refs[firstError].current?.focus();
      return;
    }

    onCreate(draft);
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
          <div className="form-field">
            <label htmlFor="agent-name">Descriptive name</label>
            <input
              ref={nameRef}
              id="agent-name"
              value={draft.name}
              onChange={(event) => update('name', event.target.value)}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'agent-name-error' : undefined}
              autoFocus
            />
            {errors.name && <span id="agent-name-error" className="field-error" role="alert">{errors.name}</span>}
          </div>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="agent-provider">Provider</label>
              <select
                id="agent-provider"
                value={draft.provider}
                onChange={(event) =>
                  update('provider', event.target.value as AgentDraft['provider'])
                }
              >
                <option value="Claude">Claude</option>
                <option value="Codex">Codex</option>
                <option value="Simulator">Simulator</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="agent-project">Project</label>
              <input
                ref={projectRef}
                id="agent-project"
                list="agent-project-options"
                value={draft.project}
                onChange={(event) => update('project', event.target.value)}
                aria-invalid={Boolean(errors.project)}
                aria-describedby={errors.project ? 'agent-project-error' : undefined}
              />
              <datalist id="agent-project-options">
                {projects.map((project) => <option key={project} value={project} />)}
              </datalist>
              {errors.project && (
                <span id="agent-project-error" className="field-error" role="alert">{errors.project}</span>
              )}
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="agent-repository">Repository</label>
            <input
              ref={repositoryRef}
              id="agent-repository"
              list="agent-repository-options"
              value={draft.repository}
              onChange={(event) => update('repository', event.target.value)}
              aria-invalid={Boolean(errors.repository)}
              aria-describedby={errors.repository ? 'agent-repository-error' : undefined}
            />
            <datalist id="agent-repository-options">
              {repositories.map((repository) => (
                <option key={repository} value={repository} />
              ))}
            </datalist>
            {errors.repository && (
              <span id="agent-repository-error" className="field-error" role="alert">
                {errors.repository}
              </span>
            )}
          </div>
          <div className="form-field">
            <label htmlFor="agent-instruction">Initial instruction</label>
            <textarea
              ref={instructionRef}
              id="agent-instruction"
              value={draft.instruction}
              onChange={(event) => update('instruction', event.target.value)}
              aria-invalid={Boolean(errors.instruction)}
              aria-describedby={errors.instruction ? 'agent-instruction-error' : undefined}
              placeholder="Describe the first task for this agent"
            />
            {errors.instruction && (
              <span id="agent-instruction-error" className="field-error" role="alert">
                {errors.instruction}
              </span>
            )}
          </div>
          <p className="simulation-note">
            <AlertCircle size={14} />
            Demo only. No provider session or worktree will be started.
          </p>
          <div className="dialog-actions">
            <button type="button" onClick={onCancel}>Cancel</button>
            <button className="primary" type="submit">
              <Sparkles size={15} />
              Create demo agent
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

