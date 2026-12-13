import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { ProviderConfiguration } from '../api/contracts';

import {
  validateAgentDraft,
  type AgentDraft,
  type AgentDraftErrors,
} from './creation';

type AgentCreationDialogProps = {
  draft: AgentDraft;
  projects: Array<{ name: string; repositories: string[] }>;
  creationMode: 'toolbar' | 'canvas';
  providers: Array<{ name: AgentDraft['provider']; available: boolean; reason: string | null; configuration: ProviderConfiguration }>;
  onChange: (draft: AgentDraft) => void;
  onCancel: () => void;
  onCreate: (draft: AgentDraft) => void;
};

export function AgentCreationDialog({
  draft,
  projects,
  creationMode,
  providers,
  onChange,
  onCancel,
  onCreate,
}: AgentCreationDialogProps) {
  const [errors, setErrors] = useState<AgentDraftErrors>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const projectRef = useRef<HTMLSelectElement>(null);
  const providerRef = useRef<HTMLSelectElement>(null);
  const repositoryRef = useRef<HTMLSelectElement>(null);
  const instructionRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Only the dialog closes, not the inspector behind it.
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [onCancel]);

  const selectedProject = projects.find((project) => project.name === draft.project);
  const selectedProvider = providers.find((provider) => provider.name === draft.provider);
  const codebases = selectedProject?.repositories ?? [];

  const update = <Key extends keyof AgentDraft>(key: Key, value: AgentDraft[Key]) => {
    onChange({ ...draft, [key]: value });
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const nextErrors = validateAgentDraft(draft);
    setErrors(nextErrors);

    const firstError = (['name', 'provider', 'project', 'repository', 'instruction'] as const).find(
      (field) => nextErrors[field],
    );
    if (firstError) {
      const refs = {
        name: nameRef,
        provider: providerRef,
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
            <label htmlFor="agent-provider">Provider</label>
            <select ref={providerRef} id="agent-provider" value={draft.provider} onChange={(event) => onChange({ ...draft, provider: event.target.value as AgentDraft['provider'], model: '', reasoningEffort: '' })} aria-invalid={Boolean(errors.provider)}>
              {providers.map((provider) => <option key={provider.name} value={provider.name} disabled={!provider.available}>{provider.name}{provider.available ? '' : ' (unavailable)'}</option>)}
            </select>
            <small>{providers.find((provider) => provider.name === draft.provider)?.reason ?? 'The local runtime used by this agent.'}</small>
            {errors.provider && <span className="field-error" role="alert">{errors.provider}</span>}
          </div>
          <div className="runtime-preferences">
            <div className="form-field">
              <label htmlFor="agent-model">Model</label>
              <select id="agent-model" value={draft.model} onChange={(event) => update('model', event.target.value)}>
                {selectedProvider?.configuration.models.map((model) => <option key={model.id || 'default'} value={model.id}>{model.name}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="agent-effort">Reasoning effort</label>
              <select id="agent-effort" value={draft.reasoningEffort} onChange={(event) => update('reasoningEffort', event.target.value)}>
                {selectedProvider?.configuration.reasoningEfforts.map((effort) => <option key={effort || 'default'} value={effort}>{effort || 'Provider default'}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="agent-approval-mode">Approvals</label>
              <select id="agent-approval-mode" value={draft.approvalMode} onChange={(event) => update('approvalMode', event.target.value as AgentDraft['approvalMode'])}>
                <option value="ask">Ask every time</option>
                <option value="auto_review">Auto review safe actions</option>
              </select>
              <small>Auto review never disables the provider sandbox.</small>
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="agent-name">Agent name</label>
            <input
              ref={nameRef}
              id="agent-name"
              value={draft.name}
              onChange={(event) => update('name', event.target.value)}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'agent-name-error' : undefined}
              autoFocus
              placeholder="Developer"
            />
            <small>A short name to identify this agent.</small>
            {errors.name && <span id="agent-name-error" className="field-error" role="alert">{errors.name}</span>}
          </div>
          <div className="form-field">
              <label htmlFor="agent-project">Project</label>
              <select ref={projectRef} id="agent-project" value={draft.project} onChange={(event) => {
                const nextProject = projects.find((project) => project.name === event.target.value);
                onChange({ ...draft, project: event.target.value, repository: nextProject?.repositories[0] ?? '' });
              }} aria-invalid={Boolean(errors.project)} aria-describedby={errors.project ? 'agent-project-error' : undefined}>
                <option value="" disabled>Choose a project</option>
                {projects.map((project) => <option key={project.name} value={project.name}>{project.name}</option>)}
              </select>
              <small>The project where this agent will work.</small>
              {errors.project && (
                <span id="agent-project-error" className="field-error" role="alert">{errors.project}</span>
              )}
              {/* There is no codebase field to show this in. */}
              {selectedProject && codebases.length === 0 && (
                <span className="field-error" role="alert">This project has no codebase, so it cannot have agents.</span>
              )}
          </div>
          {codebases.length > 1 && <div className="form-field">
            <label htmlFor="agent-repository">Codebase</label>
            <select
              ref={repositoryRef}
              id="agent-repository"
              value={draft.repository}
              onChange={(event) => update('repository', event.target.value)}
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
          <div className="form-field">
            <label htmlFor="agent-instruction">What should this agent do first?</label>
            <textarea
              ref={instructionRef}
              id="agent-instruction"
              value={draft.instruction}
              onChange={(event) => update('instruction', event.target.value)}
              aria-invalid={Boolean(errors.instruction)}
              aria-describedby={errors.instruction ? 'agent-instruction-error' : undefined}
              placeholder="Describe the first task for this agent"
            />
            <small>This becomes the agent's first task.</small>
            {errors.instruction && (
              <span id="agent-instruction-error" className="field-error" role="alert">
                {errors.instruction}
              </span>
            )}
          </div>
          <div className="dialog-actions">
            <button type="button" onClick={onCancel}>Cancel</button>
            <button className="primary" type="submit">
              <Sparkles size={15} />
              Create agent
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

